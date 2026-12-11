import { readdir } from 'node:fs/promises';
import { buffer } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { jobIds } from '@dokanflow/server';
import { QueueEvents } from 'bullmq';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PingJobResult } from '../src/jobs/system.js';
import { Harness, type Shop, waitFor } from './harness.js';

describe('worker jobs (integration)', () => {
  let h: Harness;
  let shop: Shop;
  let saleId: string;

  beforeAll(async () => {
    h = await Harness.create();
    shop = await h.createShop('Rahman Store');
    saleId = await h.createSale(shop, new Date('2026-12-01T05:00:00Z'), { quantity: 3 });
    await h.app.start();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await h.close();
  });

  const documentRow = (id: string, of: Shop = shop) =>
    h.inShop(of, (tx) => tx.document.findUniqueOrThrow({ where: { id } }));
  const failedJob = (jobId: string, of: Shop = shop) =>
    h.inShop(of, (tx) => tx.failedJob.findFirst({ where: { jobId } }));

  it('answers a ping end to end, and logs unknown jobs as failed without a shop', async () => {
    const { system } = h.app.context.queues;
    const events = new QueueEvents('system', {
      connection: { url: h.env.REDIS_URL },
      prefix: h.env.QUEUE_PREFIX,
    });
    await events.waitUntilReady();
    const ping = await system.add('ping', { sentAt: new Date().toISOString() });
    expect(((await ping.waitUntilFinished(events, 10_000)) as PingJobResult).pong).toBe(true);
    await events.close();

    const jobId = `nope-${String(Date.now())}`;
    await system.add('nope', {}, { jobId });
    const read = () =>
      h.app.context.db.withoutShop((tx) => tx.failedJob.findFirst({ where: { jobId } }));
    await waitFor(async () => (await read()) !== null);
    expect(await read()).toMatchObject({ exhausted: true, attempts: 1, tenantId: null });
    // A shop never sees rows that belong to no shop.
    expect(await failedJob(jobId)).toBeNull();
  });

  describe('invoice PDF', () => {
    it.each(['a4', 'receipt'] as const)('renders %s, stores it and marks it ready', async (f) => {
      const { document, job } = await h.requestPdf(shop, saleId, f);
      await h.app.context.queues.addInvoicePdf(job);
      await waitFor(async () => (await documentRow(document.id)).status === 'ready');
      const row = await documentRow(document.id);
      const file = await h.storage.get(row.storageKey ?? '');
      expect(file?.size).toBe(row.sizeBytes);
      expect((await buffer(file!.stream)).subarray(0, 5).toString()).toBe('%PDF-');
    });

    it('run twice, even with a new job id, makes one file and does no work twice', async () => {
      const sale = await h.createSale(shop, new Date('2026-12-01T06:00:00Z'));
      const { document, job } = await h.requestPdf(shop, sale);
      const put = vi.spyOn(h.storage, 'put');
      const { queues } = h.app.context;
      await Promise.all([queues.addInvoicePdf(job), queues.addInvoicePdf(job)]);
      await waitFor(async () => (await documentRow(document.id)).status === 'ready');
      await queues.documents.add('invoice-pdf', job, { jobId: `again-${document.id}` });
      await h.settle();
      expect(put).toHaveBeenCalledTimes(1);
      expect(await readdir(`${h.storageDir}/${shop.tenantId}/invoices/${sale}`)).toEqual([
        'a4-completed.pdf',
      ]);
    });

    it('retries with growing delays, logs each failure and marks the recovery', async () => {
      const sale = await h.createSale(shop, new Date('2026-12-01T07:00:00Z'));
      const { document, job } = await h.requestPdf(shop, sale);
      const times: number[] = [];
      const real = h.storage.put.bind(h.storage);
      vi.spyOn(h.storage, 'put').mockImplementation((key, data) => {
        times.push(Date.now());
        return times.length < 3 ? Promise.reject(new Error('disk full')) : real(key, data);
      });
      await h.app.context.queues.addInvoicePdf(job);
      const id = jobIds.invoicePdf(job);
      await waitFor(async () => (await failedJob(id))?.resolvedAt != null);
      const [first = 0, second = 0, third = 0] = times;
      expect(second - first).toBeGreaterThanOrEqual(20);
      expect(third - second).toBeGreaterThanOrEqual(40);
      expect(await failedJob(id)).toMatchObject({
        queue: 'documents',
        error: 'Error: disk full',
        attempts: 2,
        maxAttempts: 3,
        exhausted: false,
      });
      expect((await documentRow(document.id)).status).toBe('ready');
    });

    it('gives up after the last attempt and says so on the document', async () => {
      const sale = await h.createSale(shop, new Date('2026-12-01T08:00:00Z'));
      const { document, job } = await h.requestPdf(shop, sale);
      const put = vi.spyOn(h.storage, 'put').mockRejectedValue(new Error('disk gone'));
      await h.app.context.queues.addInvoicePdf(job);
      await waitFor(async () => (await documentRow(document.id)).status === 'failed');
      expect(put).toHaveBeenCalledTimes(3);
      expect(await failedJob(jobIds.invoicePdf(job))).toMatchObject({
        attempts: 3,
        exhausted: true,
        resolvedAt: null,
      });
    });
  });

  describe('tenant isolation', () => {
    it('cannot read another shop’s document, report or email through a forged job', async () => {
      const other = await h.createShop('Other shop');
      const otherSale = await h.createSale(other, new Date('2026-12-01T05:00:00Z'));
      const { document } = await h.requestPdf(other, otherSale);
      const delivery = await h.inShop(other, (tx) =>
        tx.emailDelivery.create({
          data: {
            tenantId: other.tenantId,
            userId: other.ownerId,
            kind: 'low-stock',
            dedupeKey: 'forged',
            payload: { kind: 'low-stock', date: '2026-12-01', items: [], total: 0 },
          },
        }),
      );
      const sent = h.mailer.sent.length;
      // Our shop's id with the other shop's row ids.
      const pdf = { tenantId: shop.tenantId, documentId: document.id, generation: 1 };
      const email = { tenantId: shop.tenantId, deliveryId: delivery.id };
      await h.app.context.queues.addInvoicePdf(pdf);
      await h.app.context.queues.addEmail(email);
      await waitFor(
        async () =>
          (await failedJob(jobIds.invoicePdf(pdf))) !== null &&
          (await failedJob(jobIds.email(email))) !== null,
      );
      expect((await failedJob(jobIds.invoicePdf(pdf)))?.error).toContain('not found in this shop');
      expect((await documentRow(document.id, other)).status).toBe('pending');
      expect(h.mailer.sent).toHaveLength(sent);
      // The log row belongs to the shop in the payload; the other shop cannot see it.
      expect(await failedJob(jobIds.invoicePdf(pdf), other)).toBeNull();
    });

    it('a query without a where clause still returns only the job’s own shop', async () => {
      const other = h.shops.find((s) => s.tenantId !== shop.tenantId)!;
      const read = (tenantId: string) =>
        h.app.context.db.forShop(tenantId, async (tx) => ({
          sales: await tx.sale.findMany({ select: { tenantId: true } }),
          products: await tx.product.findMany({ select: { tenantId: true } }),
          documents: await tx.document.findMany({ select: { tenantId: true } }),
          emails: await tx.emailDelivery.findMany({ select: { tenantId: true } }),
        }));
      for (const s of [shop, other]) {
        const rows = Object.values(await read(s.tenantId)).flat();
        expect(rows.length).toBeGreaterThan(0);
        expect(new Set(rows.map((r) => r.tenantId))).toEqual(new Set([s.tenantId]));
      }
      // No shop, no rows.
      expect(await h.app.context.db.withoutShop((tx) => tx.sale.count())).toBe(0);
    });

    it('cannot write into another shop from a job’s context', async () => {
      const other = h.shops.find((s) => s.tenantId !== shop.tenantId)!;
      await expect(
        h.app.context.db.forShop(shop.tenantId, (tx) =>
          tx.reportSettings.create({ data: { tenantId: other.tenantId } }),
        ),
      ).rejects.toThrow(/row-level security/i);
    });
  });

  it('lets a running job finish before shutting down, and does not start waiting ones', async () => {
    const own = await Harness.create({ WORKER_CONCURRENCY: '1' });
    const s = await own.createShop();
    const requests = [
      await own.requestPdf(s, await own.createSale(s, new Date('2026-12-01T05:00:00Z'))),
      await own.requestPdf(s, await own.createSale(s, new Date('2026-12-01T06:00:00Z'))),
    ] as const;
    const second = await own.newApp();
    let started = false;
    const real = own.storage.put.bind(own.storage);
    vi.spyOn(own.storage, 'put').mockImplementation(async (key, data) => {
      started = true;
      await sleep(400);
      await real(key, data);
    });
    await own.app.context.queues.addInvoicePdf(requests[0].job);
    await own.app.context.queues.addInvoicePdf(requests[1].job);
    await second.start();
    await waitFor(() => Promise.resolve(started));
    await second.close();
    const status = (id: string) =>
      own.inShop(s, async (tx) => (await tx.document.findUniqueOrThrow({ where: { id } })).status);
    expect(await status(requests[0].document.id)).toBe('ready');
    expect(await status(requests[1].document.id)).toBe('pending');
    expect(await own.app.context.queues.documents.getWaitingCount()).toBe(1);
    await own.close();
  });
});
