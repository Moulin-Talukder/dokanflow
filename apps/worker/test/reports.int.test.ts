import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { dailyReportSummarySchema } from '@dokanflow/shared';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EmailSendError, SmtpMailer } from '../src/email/mailer.js';
import { hasQueuedJobs } from '../src/has-queued-jobs.js';
import { runOnce } from '../src/run-once.js';
import { enqueueDueJobs } from '../src/scheduler.js';
import { Harness, type Shop, waitFor } from './harness.js';
import { pino } from 'pino';

const silent = pino({ level: 'silent' });

describe('reports, emails and the one-shot mode (integration)', () => {
  let h: Harness;
  let now = new Date('2026-12-11T02:00:00Z'); // 08:00 in Dhaka, the default report time

  beforeAll(async () => {
    h = await Harness.create({}, { now: () => now });
    await h.app.start();
  });
  beforeEach(() => {
    now = new Date('2026-12-11T02:00:00Z');
    h.mailer.sent.length = 0;
    h.mailer.failures.length = 0;
    h.shops.length = 0;
  });
  afterAll(async () => {
    await h.close();
  });

  const report = async (shop: Shop, date: string) => {
    const row = await h.inShop(shop, (tx) =>
      tx.dailyReport.findFirst({ where: { reportDate: new Date(`${date}T00:00:00Z`) } }),
    );
    return row && { ...row, summary: dailyReportSummarySchema.parse(row.summary) };
  };
  const deliveries = (shop: Shop) =>
    h.inShop(shop, (tx) => tx.emailDelivery.findMany({ orderBy: { dedupeKey: 'asc' } }));
  const tick = async () => {
    await enqueueDueJobs(h.app.context);
    await h.settle();
  };

  it('reports yesterday at the report time, with the day cut at the shop’s midnight', async () => {
    const shop = await h.createShop('Midnight Store');
    await h.createSale(shop, new Date('2026-12-09T17:59:59.999Z'), { quantity: 50 }); // 9 Dec
    await h.createSale(shop, new Date('2026-12-09T18:00:00.000Z'), { quantity: 2 }); // 10 Dec
    await h.createSale(shop, new Date('2026-12-10T17:59:59.999Z'), {
      quantity: 3,
      method: 'due',
    });
    await h.createSale(shop, new Date('2026-12-10T18:00:00.000Z'), { quantity: 40 }); // 11 Dec

    now = new Date('2026-12-11T01:59:59Z');
    await tick();
    expect(await report(shop, '2026-12-10')).toBeNull();

    now = new Date('2026-12-11T02:00:00Z');
    await tick();
    expect((await report(shop, '2026-12-10'))?.summary).toMatchObject({
      salesCount: 2,
      revenuePoisha: 5_000,
      payments: { cash: 2_000, due: 3_000 },
      complete: true,
    });
    const emails = h.mailer.sent.filter((m) => m.subject.includes('10 Dec 2026'));
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      to: shop.email,
      subject: 'Midnight Store: ৳50.00 from 2 sales on 10 Dec 2026',
    });
    // 95 of 100 sold leaves 5, which is the alert level.
    expect(h.mailer.sent.map((m) => m.subject)).toContain(
      'Midnight Store: 1 product is low on stock',
    );
  });

  it('runs each scheduled report once, however often the scheduler looks', async () => {
    const shop = await h.createShop();
    await h.createSale(shop, new Date('2026-12-10T05:00:00Z'));
    await Promise.all([enqueueDueJobs(h.app.context), enqueueDueJobs(h.app.context)]);
    await h.settle();
    const first = await report(shop, '2026-12-10');
    now = new Date('2026-12-11T09:00:00Z');
    await tick();
    // Even a duplicate job with another id changes nothing.
    await h.app.context.queues.reports.add(
      'daily-report',
      { tenantId: shop.tenantId, date: '2026-12-10', requestNo: null },
      { jobId: `duplicate-${shop.tenantId}` },
    );
    await h.settle();
    expect((await report(shop, '2026-12-10'))?.generatedAt).toEqual(first?.generatedAt);
    expect(h.mailer.sent).toHaveLength(1);
  });

  it('follows each shop’s own time, zone and email settings', async () => {
    const late = await h.createShop('Late');
    const newYork = await h.createShop('New York', { timezone: 'America/New_York' });
    const quietInbox = await h.createShop('No emails');
    for (const shop of [late, newYork, quietInbox]) {
      await h.createSale(shop, new Date('2026-12-09T15:00:00Z'));
      await h.createSale(shop, new Date('2026-12-10T15:00:00Z'));
    }
    await h.inShop(late, (tx) =>
      tx.reportSettings.create({ data: { tenantId: late.tenantId, reportTimeMinutes: 22 * 60 } }),
    );
    await h.inShop(quietInbox, (tx) =>
      tx.reportSettings.create({
        data: { tenantId: quietInbox.tenantId, dailyReportEmail: false, lowStockEmail: false },
      }),
    );
    await tick();
    expect(await report(quietInbox, '2026-12-10')).not.toBeNull();
    expect(await deliveries(quietInbox)).toEqual([]);
    // Not 22:00 yet in Dhaka, and still 10 December in New York.
    expect(await report(late, '2026-12-10')).toBeNull();
    expect(await report(newYork, '2026-12-10')).toBeNull();
    expect(await report(newYork, '2026-12-09')).not.toBeNull();
    now = new Date('2026-12-11T16:00:00Z'); // 22:00 in Dhaka, 11:00 in New York
    await tick();
    expect(await report(late, '2026-12-10')).not.toBeNull();
    expect(await report(newYork, '2026-12-10')).not.toBeNull();
  });

  it('saves a quiet day’s report without emailing, and skips days before the shop opened', async () => {
    const idle = await h.createShop('Idle');
    const fresh = await h.createShop('New', { createdAt: new Date('2026-12-10T19:00:00Z') });
    await tick();
    expect((await report(idle, '2026-12-10'))?.summary.salesCount).toBe(0);
    expect(await report(fresh, '2026-12-10')).toBeNull();
    expect(h.mailer.sent).toEqual([]);
  });

  it('an owner’s run emails each request once, and shows today as incomplete', async () => {
    const shop = await h.createShop('On demand');
    await h.createSale(shop, new Date('2026-12-11T01:00:00Z'));
    const job = { tenantId: shop.tenantId, date: '2026-12-11', requestNo: 1 };
    await h.app.context.queues.addDailyReport(job);
    await h.settle();
    await h.app.context.queues.reports.add('daily-report', job, { jobId: `x-${shop.tenantId}` });
    await h.settle();
    expect((await report(shop, '2026-12-11'))?.summary.complete).toBe(false);
    expect(h.mailer.sent).toHaveLength(1);
    expect(h.mailer.sent[0]?.text).toContain('figures so far');
    await h.app.context.queues.addDailyReport({ ...job, requestNo: 2 });
    await h.settle();
    expect(h.mailer.sent).toHaveLength(2);
  });

  describe('email delivery', () => {
    const oneSale = async (name: string) => {
      const shop = await h.createShop(name);
      await h.createSale(shop, new Date('2026-12-10T05:00:00Z'));
      return shop;
    };

    it('retries a refused connection and sends once', async () => {
      const shop = await oneSale('Retry');
      h.mailer.failures.push(new EmailSendError('retry', new Error('ECONNREFUSED')));
      await tick();
      expect(h.mailer.sent).toHaveLength(1);
      expect(await deliveries(shop)).toMatchObject([{ status: 'sent', attempts: 2 }]);
    });

    it('never sends again when the outcome is unknown or the address is refused', async () => {
      const unknown = await oneSale('Unknown');
      h.mailer.failures.push(new EmailSendError('uncertain', new Error('socket closed')));
      await tick();
      expect(await deliveries(unknown)).toMatchObject([{ status: 'uncertain', attempts: 1 }]);
      const refused = await oneSale('Refused');
      h.mailer.failures.push(new EmailSendError('permanent', new Error('550 no such user')));
      await tick();
      expect(await deliveries(refused)).toMatchObject([{ status: 'failed', attempts: 1 }]);
      now = new Date(now.getTime() + 3_600_000);
      await tick();
      expect(h.mailer.sent).toEqual([]);
    });

    it('does not resend an email whose worker died while sending', async () => {
      const shop = await oneSale('Crash');
      const delivery = await h.inShop(shop, (tx) =>
        tx.emailDelivery.create({
          data: {
            tenantId: shop.tenantId,
            userId: shop.ownerId,
            kind: 'low-stock',
            dedupeKey: 'crashed',
            payload: { kind: 'low-stock', date: '2026-12-10', items: [], total: 0 },
            status: 'sending',
            claimedAt: new Date(now.getTime() - 10 * 60_000),
          },
        }),
      );
      await h.app.context.queues.addEmail({ tenantId: shop.tenantId, deliveryId: delivery.id });
      await h.settle();
      expect(await deliveries(shop)).toMatchObject([{ status: 'uncertain' }]);
      expect(h.mailer.sent).toEqual([]);
    });

    it('rescues an email whose job was lost, and skips someone who is no longer the owner', async () => {
      const shop = await h.createShop('Lost job');
      const outbox = (dedupeKey: string, userId: string) => ({
        tenantId: shop.tenantId,
        userId,
        kind: 'low-stock',
        dedupeKey,
        payload: { kind: 'low-stock', date: '2026-12-10', items: [], total: 2 },
        createdAt: new Date(now.getTime() - 5 * 60_000),
      });
      const stranger = await h.createShop('Elsewhere');
      await h.inShop(shop, (tx) =>
        tx.emailDelivery.createMany({
          data: [outbox('a', shop.ownerId), outbox('b', stranger.ownerId)],
        }),
      );
      await tick();
      expect((await deliveries(shop)).map((d) => d.status)).toEqual(['sent', 'skipped']);
      expect(h.mailer.sent.map((m) => m.to)).toEqual([shop.email]);
    });
  });

  it('SmtpMailer speaks real SMTP, and knows when a lost connection is uncertain', async () => {
    const received: string[] = [];
    let mode: 'accept' | 'busy' | 'refuse' | 'drop-after' | 'drop-before' = 'accept';
    const server = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onRcptTo(_address, _session, done) {
        if (mode === 'refuse') {
          done(Object.assign(new Error('No such user'), { responseCode: 550 }));
        } else if (mode === 'busy') {
          done(Object.assign(new Error('Try later'), { responseCode: 451 }));
        } else if (mode === 'drop-before') {
          for (const connection of server.connections) connection.close();
        } else done();
      },
      onData(stream, _session, done) {
        const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('end', () => {
          if (mode === 'drop-after') {
            for (const connection of server.connections) connection.close();
            return;
          }
          received.push(Buffer.concat(chunks).toString());
          done();
        });
      },
    });
    server.on('error', () => undefined);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.server.address() as AddressInfo;
    const mailer = new SmtpMailer({
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: port,
      SMTP_SECURE: false,
      SMTP_USER: undefined,
      SMTP_PASSWORD: undefined,
      EMAIL_FROM: 'DokanFlow <reports@test.local>',
    });
    const message = {
      to: 'owner@test.local',
      subject: 'Daily report',
      text: 'Revenue 50.00',
      html: '<p>Revenue 50.00</p>',
      messageId: '<id-1@shop.example>',
    };
    const failure = async () => {
      try {
        await mailer.send(message);
        return 'sent';
      } catch (error) {
        return error instanceof EmailSendError ? error.failure : error;
      }
    };
    expect(await failure()).toBe('sent');
    expect(received[0]).toContain('To: owner@test.local');
    expect(received[0]).toContain('Message-ID: <id-1@shop.example>');
    mode = 'busy';
    expect(await failure()).toBe('retry');
    mode = 'refuse';
    expect(await failure()).toBe('permanent');
    mode = 'drop-before';
    expect(await failure()).toBe('retry');
    mode = 'drop-after';
    expect(await failure()).toBe('uncertain');
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    expect(await failure()).toBe('retry');
  });

  it('the one-shot mode does everything due, including follow-up jobs, and then stops', async () => {
    const own = await Harness.create({}, { now: () => now });
    const shop = await own.createShop('Cron shop');
    const sale = await own.createSale(shop, new Date('2026-12-10T05:00:00Z'));
    const { document, job } = await own.requestPdf(shop, sale);
    await own.app.context.queues.addInvoicePdf(job);

    const first = await own.newApp({ now: () => now });
    expect(await runOnce(first, silent, 30)).toEqual({ drained: true, failures: 0 });
    await first.close();
    const row = await own.inShop(shop, (tx) =>
      tx.document.findUniqueOrThrow({ where: { id: document.id } }),
    );
    expect(row.status).toBe('ready');
    expect(own.mailer.sent).toHaveLength(1);

    // Nothing new is due: a second run, or two at once, add nothing.
    const [a, b] = await Promise.all([
      own.newApp({ now: () => now }),
      own.newApp({ now: () => now }),
    ]);
    await Promise.all([runOnce(a, silent, 30), runOnce(b, silent, 30)]);
    await Promise.all([a.close(), b.close()]);
    expect(own.mailer.sent).toHaveLength(1);
    await own.close();
  });

  it('marks emails skipped while email is turned off, and sends none', async () => {
    const own = await Harness.create({ EMAIL_ENABLED: 'false' }, { now: () => now });
    const shop = await own.createShop('Quiet mail');
    await own.createSale(shop, new Date('2026-12-10T05:00:00Z'));
    const app = await own.newApp({ now: () => now });
    expect(await runOnce(app, silent, 30)).toEqual({ drained: true, failures: 0 });
    await app.close();
    expect(own.mailer.sent).toHaveLength(0);
    const emails = await own.inShop(shop, (tx) => tx.emailDelivery.findMany());
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ status: 'skipped', error: 'Outgoing email is turned off' });
    await own.close();
  });

  it('sees queued jobs without opening the database', async () => {
    const own = await Harness.create();
    expect(await hasQueuedJobs(own.env)).toBe(false);
    const shop = await own.createShop('Queued');
    const sale = await own.createSale(shop, new Date('2026-12-10T05:00:00Z'));
    const { job } = await own.requestPdf(shop, sale);
    await own.app.context.queues.addInvoicePdf(job);
    expect(await hasQueuedJobs(own.env)).toBe(true);
    await own.close();
  });

  it('deletes login sessions a week after they ended, and keeps the others', async () => {
    const own = await Harness.create();
    const shop = await own.createShop('Sessions');
    const day = 24 * 60 * 60_000;
    const at = (days: number) => new Date(Date.now() + days * day);
    const session = (expiresAt: Date, revokedAt: Date | null = null) =>
      own.prisma.authSession.create({
        data: {
          id: randomUUID(),
          userId: shop.ownerId,
          createdAt: at(-40),
          expiresAt,
          revokedAt,
          refreshTokens: {
            create: {
              userId: shop.ownerId,
              tenantId: shop.tenantId,
              tokenHash: randomUUID(),
              expiresAt,
              ip: '203.0.113.1',
            },
          },
        },
      });
    await session(at(-8));
    await session(at(20), at(-8));
    const kept = [await session(at(-6)), await session(at(20), at(-1)), await session(at(20))];
    await enqueueDueJobs(own.app.context);
    const where = { userId: shop.ownerId };
    const left = await own.prisma.authSession.findMany({ where });
    expect(left.map((s) => s.id).sort()).toEqual(kept.map((s) => s.id).sort());
    expect(await own.prisma.refreshToken.count({ where })).toBe(3);
    await own.close();
  });

  it('the one-shot mode leaves a failed job for a later run, which finishes it', async () => {
    const own = await Harness.create({ JOB_BACKOFF_MS: '1500' }, { now: () => now });
    const shop = await own.createShop('Flaky');
    await own.createSale(shop, new Date('2026-12-10T05:00:00Z'));
    own.mailer.failures.push(new EmailSendError('retry', new Error('mail server down')));
    const first = await own.newApp({ now: () => now });
    expect(await runOnce(first, silent, 30)).toEqual({ drained: true, failures: 1 });
    await first.close();
    expect(own.mailer.sent).toHaveLength(0);
    await waitFor(async () => (await own.app.countDueJobs()) === 1);
    const later = await own.newApp({ now: () => now });
    expect(await runOnce(later, silent, 30)).toEqual({ drained: true, failures: 0 });
    await later.close();
    expect(own.mailer.sent).toHaveLength(1);
    await own.close();
  });
});
