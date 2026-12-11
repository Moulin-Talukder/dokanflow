import { randomUUID } from 'node:crypto';
import { withDbContext } from '@dokanflow/db';
import { jobIds, NoDemoSnapshotError, restoreDemoShop, takeDemoSnapshot } from '@dokanflow/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enqueueDueJobs } from '../src/scheduler.js';
import { Harness, type Shop, waitFor } from './harness.js';

const SEEDED_AT = new Date('2026-12-01T14:00:00Z');
const NOW = new Date('2026-12-11T14:30:00Z');

describe('demo reset (integration)', () => {
  let h: Harness;
  let demo: Shop;
  let real: Shop;
  let seededSale: string;

  const context = (shop: Shop) => ({ tenantId: shop.tenantId, userId: shop.ownerId });

  /** Everything a shop has, to compare before and after. */
  const contents = (shop: Shop) =>
    h.inShop(shop, async (tx) => ({
      products: await tx.product.findMany({ orderBy: { id: 'asc' } }),
      customers: await tx.customer.findMany({ orderBy: { id: 'asc' } }),
      sales: await tx.sale.findMany({
        include: { items: true, payments: true },
        orderBy: { id: 'asc' },
      }),
      movements: await tx.stockMovement.findMany({ orderBy: { id: 'asc' } }),
      levels: await tx.stockLevel.findMany(),
      ledger: await tx.customerLedgerEntry.findMany({ orderBy: { id: 'asc' } }),
      balances: await tx.customerBalance.findMany(),
      counter: await tx.invoiceCounter.findMany(),
      documents: await tx.document.findMany(),
    }));

  beforeAll(async () => {
    h = await Harness.create({ DEMO_ENABLED: 'true', DEMO_RESET_HOURS: '6' }, { now: () => NOW });
    demo = await h.createShop('Demo', { isDemo: true });
    real = await h.createShop('Real');
    for (const shop of [demo, real]) {
      const id = await h.createSale(shop, new Date('2026-12-01T05:00:00Z'), { quantity: 4 });
      await h.createSale(shop, new Date('2026-12-01T13:00:00Z'), { quantity: 2, method: 'due' });
      if (shop === demo) seededSale = id;
    }
    await withDbContext(h.owner, context(demo), (tx) =>
      takeDemoSnapshot(tx, demo.tenantId, SEEDED_AT),
    );
    await h.app.start();
  });
  afterAll(async () => {
    await h.close();
  });

  it('restores the demo shop, keeps its sessions, and leaves other shops alone', async () => {
    // A visitor is signed in, and has changed things.
    const sessionId = randomUUID();
    await h.prisma.authSession.create({
      data: { id: sessionId, userId: demo.ownerId, expiresAt: new Date('2027-01-01T00:00:00Z') },
    });
    const visitorSale = await h.createSale(demo, new Date('2026-12-11T10:00:00Z'), {
      quantity: 50,
      method: 'due',
    });
    const { document, job } = await h.requestPdf(demo, visitorSale);
    await h.app.context.queues.addInvoicePdf(job);
    const key = `${demo.tenantId}/invoices/${visitorSale}/a4-completed.pdf`;
    await waitFor(() => h.storage.exists(key));
    await h.inShop(demo, async (tx) => {
      await tx.product.update({ where: { id: demo.productId }, data: { name: 'Changed' } });
      await tx.product.create({
        data: {
          tenantId: demo.tenantId,
          name: 'Visitor product',
          sku: 'VISITOR',
          unit: 'piece',
          pricePoisha: 1,
          costPoisha: 1,
        },
      });
      await tx.reportSettings.create({
        data: { tenantId: demo.tenantId, dailyReportEmail: false },
      });
    });
    const realBefore = await contents(real);
    const sessionBefore = await h.prisma.authSession.findUnique({ where: { id: sessionId } });

    await enqueueDueJobs(h.app.context);
    await h.settle();

    const after = await contents(demo);
    expect(after.products.map((p) => [p.id, p.name])).toEqual([[demo.productId, 'Soap']]);
    expect(after.sales).toHaveLength(2);
    // Same ids, moved ten days on, same time of day.
    const sale = after.sales.find((s) => s.id === seededSale);
    expect(sale?.createdAt.toISOString()).toBe('2026-12-11T05:00:00.000Z');
    // The triggers rebuilt stock and balances: 100 − 4 − 2, and one ৳20.00 due.
    expect(after.levels.map((l) => l.quantity)).toEqual([94]);
    expect(after.balances.map((b) => b.balancePoisha)).toEqual([2_000]);
    expect(after.documents.map((d) => d.id)).not.toContain(document.id);
    expect(await h.storage.exists(key)).toBe(false);
    const extras = await h.inShop(demo, async (tx) => ({
      settings: await tx.reportSettings.count(),
      reports: await tx.dailyReport.count({ where: { status: 'ready' } }),
    }));
    expect(extras.settings).toBe(0);
    expect(extras.reports).toBeGreaterThanOrEqual(7);

    // The restored reports are not due again, so nobody is emailed about them.
    await enqueueDueJobs(h.app.context);
    await h.settle();
    expect(h.mailer.sent.filter((m) => m.to === demo.email)).toEqual([]);

    // Sessions, the user and the membership are exactly as they were.
    expect(await h.prisma.authSession.findUnique({ where: { id: sessionId } })).toEqual(
      sessionBefore,
    );
    expect(await h.inShop(demo, (tx) => tx.membership.count())).toBe(1);
    // The real shop did not change in any way.
    expect(await contents(real)).toEqual(realBefore);
    // And the demo shop can trade on: the next invoice number is free.
    await h.createSale(demo, NOW, { quantity: 1 });
  });

  it('resets once per slot, however many times the job runs', async () => {
    const before = await contents(demo);
    expect(before.sales).toHaveLength(3);
    await enqueueDueJobs(h.app.context);
    const slot = '2026-12-11T12:00:00.000Z';
    await h.app.context.queues.system.add(
      'demo-reset',
      { slot },
      { jobId: `again-${jobIds.demoReset({ slot })}` },
    );
    await h.settle();
    expect(await contents(demo)).toEqual(before);
  });

  it('does nothing when demo mode is off, even for a job already queued', async () => {
    const off = await Harness.create({}, { now: () => new Date('2026-12-12T14:30:00Z') });
    off.shops.push(demo);
    const before = await contents(demo);
    await off.app.start();
    await enqueueDueJobs(off.app.context);
    expect(await off.app.context.queues.system.count()).toBe(0);
    await off.app.context.queues.addDemoReset({ slot: '2026-12-12T12:00:00.000Z' });
    await off.settle();
    expect((await contents(demo)).sales).toEqual(before.sales);
    await off.close();
  });

  it('the database itself refuses to clear a shop that is not a demo shop', async () => {
    const before = await contents(real);
    const clear = (tenantId: string | null) =>
      withDbContext(
        h.prisma,
        { tenantId, userId: null },
        (tx) => tx.$executeRaw`SELECT app_clear_demo_shop()`,
      );
    await expect(clear(real.tenantId)).rejects.toThrow(/not_a_demo_shop/);
    await expect(clear(null)).rejects.toThrow(/not_a_demo_shop/);
    await expect(h.inShop(real, (tx) => restoreDemoShop(tx, real.tenantId, NOW))).rejects.toThrow(
      NoDemoSnapshotError,
    );
    // app_user cannot forge a snapshot either.
    await expect(
      h.inShop(real, (tx) =>
        tx.demoSnapshot.create({ data: { tenantId: real.tenantId, takenAt: NOW, data: {} } }),
      ),
    ).rejects.toThrow(/permission denied/i);
    expect(await contents(real)).toEqual(before);
  });

  it('a reset that fails half way changes nothing', async () => {
    const before = await contents(demo);
    await expect(
      h.inShop(demo, async (tx) => {
        await restoreDemoShop(tx, demo.tenantId, NOW);
        throw new Error('power cut');
      }),
    ).rejects.toThrow('power cut');
    expect(await contents(demo)).toEqual(before);
  });
});
