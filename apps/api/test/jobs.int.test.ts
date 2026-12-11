import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { withDbContext } from '@dokanflow/db';
import type { FileStorage } from '@dokanflow/server';
import {
  addDays,
  apiErrorSchema,
  dailyReportListResponseSchema,
  dailyReportSchema,
  type DocumentInfo,
  documentSchema,
  localDateTime,
  reportSettingsResponseSchema,
  type Sale,
  saleSchema,
} from '@dokanflow/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/infra/prisma.service.js';
import { FILE_STORAGE, JobProducer } from '../src/jobs/job-producer.js';
import { fixtures } from './fixtures.js';
import {
  createTestApp,
  registerOwner,
  resetRateLimits,
  type Session,
  type TestApp,
} from './helpers.js';

/**
 * The API's side of background jobs: what it records, what it queues, who may ask, and
 * what it hands out. The worker's own tests (apps/worker/test) cover running the jobs.
 */
describe('invoice PDFs and daily reports (integration)', () => {
  let testApp: TestApp;
  let app: INestApplication;
  let server: Server;
  let producer: JobProducer;
  let storage: FileStorage;
  let owner: Session;
  let other: Session;
  let sale: Sale;

  const today = () => localDateTime(new Date(), 'Asia/Dhaka').date;
  const bearer = (token: string): [string, string] => ['authorization', `Bearer ${token}`];

  beforeAll(async () => {
    testApp = await createTestApp();
    ({ app, server } = testApp);
    producer = app.get(JobProducer);
    storage = app.get<FileStorage>(FILE_STORAGE);
    owner = await registerOwner(server, 'jobs-a');
    other = await registerOwner(server, 'jobs-b');
    sale = await sell(owner);
  });
  beforeEach(async () => {
    await resetRateLimits(testApp);
  });
  afterAll(async () => {
    for (const queue of producer.queues.all) await queue.obliterate({ force: true });
    await app.close();
    await rm(testApp.env.STORAGE_DIR, { recursive: true, force: true });
  });

  async function sell(session: Session): Promise<Sale> {
    const item = await fixtures(server).product(session.accessToken, 10, 5_000);
    const res = await request(server)
      .post('/api/sales')
      .set(...bearer(session.accessToken))
      .set('idempotency-key', randomUUID())
      .send({
        lines: [{ productId: item.id, quantity: 1 }],
        payment: { method: 'cash', tenderedPoisha: 5_000 },
        expectedTotalPoisha: 5_000,
      })
      .expect(201);
    return saleSchema.parse(res.body);
  }

  async function requestPdf(session: Session, saleId: string, format = 'a4') {
    const res = await request(server)
      .post(`/api/sales/${saleId}/invoice-pdf`)
      .set(...bearer(session.accessToken))
      .send({ format })
      .expect(202);
    return documentSchema.parse(res.body);
  }

  const inShop = <T>(session: Session, fn: Parameters<typeof withDbContext<T>>[2]): Promise<T> =>
    withDbContext(
      app.get(PrismaService).client,
      { tenantId: session.body.session.tenant.id, userId: session.body.session.user.id },
      fn,
    );

  /** Stands in for the worker. */
  async function finish(session: Session, document: DocumentInfo): Promise<string> {
    const key = `${session.body.session.tenant.id}/invoices/${document.id}.pdf`;
    await storage.put(key, Buffer.from('%PDF-test'));
    await inShop(session, (tx) =>
      tx.document.update({
        where: { id: document.id },
        data: { status: 'ready', storageKey: key, sizeBytes: 9, readyAt: new Date() },
      }),
    );
    return key;
  }

  const download = (session: Session, id: string) =>
    request(server)
      .get(`/api/documents/${id}/file`)
      .set(...bearer(session.accessToken));

  describe('invoice PDF', () => {
    it('queues one job however often it is asked for, then serves the file', async () => {
      const [first, second] = await Promise.all([
        requestPdf(owner, sale.id),
        requestPdf(owner, sale.id),
      ]);
      expect(second.id).toBe(first.id);
      expect(first).toMatchObject({ status: 'pending', fileName: `${sale.invoiceNumber}.pdf` });
      const jobs = await producer.queues.documents.getJobs(['waiting']);
      expect(
        jobs.filter((j) => (j.data as { documentId: string }).documentId === first.id),
      ).toHaveLength(1);
      await download(owner, first.id).expect(404);

      await finish(owner, first);
      expect((await requestPdf(owner, sale.id)).status).toBe('ready');
      const file = await download(owner, first.id).expect(200);
      expect(file.headers['content-type']).toBe('application/pdf');
      expect(file.headers['content-disposition']).toBe(
        `attachment; filename="${sale.invoiceNumber}.pdf"`,
      );
      expect((file.body as Buffer).toString()).toBe('%PDF-test');
    });

    it('keeps A4 and 80 mm apart', async () => {
      const receipt = await requestPdf(owner, sale.id, 'receipt');
      expect(receipt.id).not.toBe((await requestPdf(owner, sale.id)).id);
      expect(receipt.fileName).toBe(`${sale.invoiceNumber}-80mm.pdf`);
    });

    it('makes the file again when it failed or is gone from the disk', async () => {
      const target = await sell(owner);
      const document = await requestPdf(owner, target.id);
      const key = await finish(owner, document);
      await storage.delete(key);
      await download(owner, document.id).expect(404);
      expect((await requestPdf(owner, target.id)).status).toBe('pending');
      await inShop(owner, (tx) =>
        tx.document.update({ where: { id: document.id }, data: { status: 'failed' } }),
      );
      expect((await requestPdf(owner, target.id)).status).toBe('pending');
      const jobs = await producer.queues.documents.getJobs(['waiting']);
      const generations = jobs
        .map((j) => j.data as { documentId: string; generation: number })
        .filter((d) => d.documentId === document.id)
        .map((d) => d.generation);
      expect(generations.sort()).toEqual([1, 2, 3]);
    });

    it('never hands out an unstamped invoice of a sale that was voided', async () => {
      const target = await sell(owner);
      const before = await requestPdf(owner, target.id);
      await finish(owner, before);
      await request(server)
        .post(`/api/sales/${target.id}/void`)
        .set(...bearer(owner.accessToken))
        .send({ reason: 'Returned' })
        .expect(200);
      await download(owner, before.id).expect(404);
      const after = await requestPdf(owner, target.id);
      expect(after.id).not.toBe(before.id);
      expect(after.status).toBe('pending');
    });

    it('hides another shop’s sale, document and file', async () => {
      const document = await requestPdf(owner, sale.id);
      await request(server)
        .post(`/api/sales/${sale.id}/invoice-pdf`)
        .set(...bearer(other.accessToken))
        .send({ format: 'a4' })
        .expect(404);
      await request(server)
        .get(`/api/documents/${document.id}`)
        .set(...bearer(other.accessToken))
        .expect(404);
      await download(other, document.id).expect(404);
      await request(server).get(`/api/documents/${document.id}/file`).expect(401);
    });
  });

  describe('daily reports', () => {
    const run = (token: string, date: string) =>
      request(server)
        .post('/api/reports/daily')
        .set(...bearer(token))
        .send({ date });

    it('starts a run once while it is in progress, and lists it', async () => {
      const date = addDays(today(), -1);
      const first = dailyReportSchema.parse((await run(owner.accessToken, date).expect(202)).body);
      expect(first).toMatchObject({ date, status: 'pending', summary: null });
      await run(owner.accessToken, date).expect(202);
      const jobs = await producer.queues.reports.getJobs(['waiting']);
      const mine = jobs.filter(
        (j) => (j.data as { tenantId: string }).tenantId === owner.body.session.tenant.id,
      );
      expect(mine.map((j) => j.data as unknown)).toEqual([
        { tenantId: owner.body.session.tenant.id, date, requestNo: 1 },
      ]);
      const list = await request(server)
        .get('/api/reports/daily')
        .set(...bearer(owner.accessToken))
        .expect(200);
      expect(dailyReportListResponseSchema.parse(list.body).items.map((r) => r.date)).toEqual([
        date,
      ]);
      // The other shop has none.
      await request(server)
        .get(`/api/reports/daily/${date}`)
        .set(...bearer(other.accessToken))
        .expect(404);
    });

    it('accepts today but not tomorrow, and refuses dates that do not exist', async () => {
      await run(other.accessToken, today()).expect(202);
      const future = await run(other.accessToken, addDays(today(), 1)).expect(400);
      expect(apiErrorSchema.parse(future.body).error.issues).toEqual([
        { path: 'date', message: 'Choose today or an earlier date' },
      ]);
      await run(other.accessToken, '2026-02-30').expect(400);
    });

    it('lets owners set the time and emails; managers only read; cashiers see nothing', async () => {
      const { staffToken } = fixtures(server);
      const manager = await staffToken(owner.accessToken, 'manager');
      const cashier = await staffToken(owner.accessToken, 'cashier');
      const get = (token: string) =>
        request(server)
          .get('/api/reports/settings')
          .set(...bearer(token));
      const put = (token: string, body: object) =>
        request(server)
          .put('/api/reports/settings')
          .set(...bearer(token))
          .send(body);

      expect(
        reportSettingsResponseSchema.parse((await get(owner.accessToken).expect(200)).body),
      ).toEqual({
        reportTime: '08:00',
        dailyReportEmail: true,
        lowStockEmail: true,
        timeZone: 'Asia/Dhaka',
        today: today(),
      });
      const changed = { reportTime: '21:30', dailyReportEmail: false, lowStockEmail: true };
      expect((await put(owner.accessToken, changed).expect(200)).body).toMatchObject(changed);
      expect((await get(manager).expect(200)).body).toMatchObject(changed);
      expect((await get(other.accessToken).expect(200)).body).toMatchObject({
        reportTime: '08:00',
      });

      await put(owner.accessToken, { ...changed, reportTime: '25:00' }).expect(400);
      await put(manager, changed).expect(403);
      await run(manager, today()).expect(403);
      await get(cashier).expect(403);
      await run(cashier, today()).expect(403);
    });
  });
});
