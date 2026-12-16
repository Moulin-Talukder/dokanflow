import { loadReportPreferences, toDbDate } from '@dokanflow/server';
import { demoResetSlotStart, latestDueReportDate, localDateTime } from '@dokanflow/shared';
import type { JobContext } from './context.js';
import type { Shop } from './db.js';

/** Work still "pending" after this long lost its job (e.g. Redis was down), so add it again. */
const RESCUE_AFTER_MS = 60_000;

/** How long ended login sessions are kept before they are deleted. */
const SESSION_RETENTION_MS = 7 * 24 * 60 * 60_000;

/**
 * Looks at what should exist by now and adds jobs for what does not: scheduled reports,
 * demo resets, and requests whose job went missing. Postgres is the memory, so it does
 * not matter how often this runs, who runs it, or how long it was not run: the
 * long-running worker calls it every minute and the one-shot command once. Fixed job ids
 * make overlapping calls harmless.
 */
export async function enqueueDueJobs(context: JobContext): Promise<{ shops: number }> {
  const { db, logger } = context;
  const now = context.now();
  const shops = await db.activeShops();
  const errors: unknown[] = [];
  for (const shop of shops) {
    try {
      await enqueueForShop(context, shop, now);
    } catch (error) {
      // One shop's problem must not delay the others' reports.
      logger.error({ err: error, tenantId: shop.id }, 'Could not schedule work for a shop');
      errors.push(error);
    }
  }
  await enqueueDemoReset(context, now);
  const purged = await db.purgeEndedSessions(new Date(now.getTime() - SESSION_RETENTION_MS));
  if (purged > 0) logger.info({ purged }, 'Deleted ended login sessions');
  if (errors.length > 0) {
    throw new AggregateError(errors, `Scheduling failed for ${String(errors.length)} shop(s)`);
  }
  return { shops: shops.length };
}

async function enqueueForShop({ db, queues }: JobContext, shop: Shop, now: Date): Promise<void> {
  const tenantId = shop.id;
  const before = new Date(now.getTime() - RESCUE_AFTER_MS);
  const due = await db.forShop(tenantId, async (tx) => {
    const { reportTimeMinutes } = await loadReportPreferences(tx, tenantId);
    const date = latestDueReportDate({ now, timeZone: shop.timeZone, reportTimeMinutes });
    const existing = await tx.dailyReport.findUnique({
      where: { tenantId_reportDate: { tenantId, reportDate: toDbDate(date) } },
      select: { scheduledAt: true },
    });
    const opened = localDateTime(shop.createdAt, shop.timeZone).date;
    return {
      // No reports for days before the shop existed.
      reportDate: !existing?.scheduledAt && date >= opened ? date : null,
      documents: await tx.document.findMany({
        where: { tenantId, status: 'pending', requestedAt: { lt: before } },
        select: { id: true, generation: true },
      }),
      requests: await tx.dailyReport.findMany({
        where: { tenantId, status: 'pending', requestedAt: { lt: before } },
        select: { reportDate: true, requestNo: true },
      }),
      emails: await tx.emailDelivery.findMany({
        where: { tenantId, status: 'pending', createdAt: { lt: before } },
        select: { id: true },
      }),
    };
  });

  if (due.reportDate) {
    await queues.addDailyReport({ tenantId, date: due.reportDate, requestNo: null });
  }
  for (const document of due.documents) {
    await queues.addInvoicePdf({
      tenantId,
      documentId: document.id,
      generation: document.generation,
    });
  }
  for (const request of due.requests) {
    await queues.addDailyReport({
      tenantId,
      date: request.reportDate.toISOString().slice(0, 10),
      requestNo: request.requestNo,
    });
  }
  for (const email of due.emails) await queues.addEmail({ tenantId, deliveryId: email.id });
}

async function enqueueDemoReset({ db, queues, settings }: JobContext, now: Date): Promise<void> {
  if (settings.demoResetHours === null) return;
  const slot = demoResetSlotStart(now, settings.demoResetHours);
  for (const tenantId of await db.demoShopIds()) {
    const snapshot = await db.forShop(tenantId, (tx) =>
      tx.demoSnapshot.findUnique({
        where: { tenantId },
        select: { takenAt: true, lastResetAt: true },
      }),
    );
    if (snapshot && (snapshot.lastResetAt ?? snapshot.takenAt) < slot) {
      await queues.addDemoReset({ slot: slot.toISOString() });
      return;
    }
  }
}
