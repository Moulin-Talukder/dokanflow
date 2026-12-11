import {
  dailyReportJobSchema,
  findLowStock,
  generateDailyReport,
  loadReportPreferences,
  toDbDate,
} from '@dokanflow/server';
import type { TransactionClient } from '@dokanflow/db';
import { isQuietDay } from '@dokanflow/shared';
import { UnrecoverableError } from 'bullmq';
import type { JobHandler } from '../context.js';
import type { EmailPayload } from '../email/templates.js';

/** A long list is no longer an alert; the email links to the full one. */
const LOW_STOCK_EMAIL_LIMIT = 25;

/**
 * Puts one email per owner in the outbox. The dedupe key says which occasion it is for,
 * and is unique per shop, so a job that runs twice adds nothing the second time.
 */
async function queueForOwners(
  tx: TransactionClient,
  tenantId: string,
  occasion: string,
  payload: EmailPayload,
): Promise<void> {
  const owners = await tx.membership.findMany({
    where: { tenantId, role: 'owner', user: { status: 'active', email: { not: null } } },
    select: { userId: true },
  });
  await tx.emailDelivery.createMany({
    data: owners.map(({ userId }) => ({
      tenantId,
      userId,
      kind: payload.kind,
      dedupeKey: `${occasion}:${userId}`,
      payload,
    })),
    skipDuplicates: true,
  });
}

/**
 * Produces one day's report and, in the same transaction, the emails that go with it.
 * The scheduled run emails the day's summary and a low-stock alert, unless nothing
 * happened that day; a run an owner asked for always emails the summary. Both follow the
 * email settings.
 */
export const dailyReportHandler: JobHandler = {
  async run({ db, queues, now }, data) {
    const job = dailyReportJobSchema.parse(data);
    const { tenantId, date } = job;
    const scheduled = job.requestNo === null;
    const occasion = `${date}:${scheduled ? 'scheduled' : `r${String(job.requestNo)}`}`;

    const pending = await db.forShop(tenantId, async (tx) => {
      const shop = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { timezone: true },
      });
      if (!shop) throw new UnrecoverableError('Shop not found');
      const existing = await tx.dailyReport.findUnique({
        where: { tenantId_reportDate: { tenantId, reportDate: toDbDate(date) } },
        select: { scheduledAt: true },
      });
      // A repeat of the scheduled run only makes sure its emails are on their way.
      if (!scheduled || !existing?.scheduledAt) {
        const at = now();
        const summary = await generateDailyReport(tx, {
          tenantId,
          date,
          timeZone: shop.timezone,
          now: at,
          scheduled,
        });
        const preferences = await loadReportPreferences(tx, tenantId);
        // Nothing sold means stock has not moved either, so the schedule stays silent.
        const worthSending = !scheduled || !isQuietDay(summary);
        if (preferences.dailyReportEmail && worthSending) {
          await queueForOwners(tx, tenantId, `daily-report:${occasion}`, {
            kind: 'daily-report',
            date,
            summary,
          });
        }
        if (scheduled && preferences.lowStockEmail && worthSending) {
          const low = await findLowStock(tx, tenantId);
          if (low.length > 0) {
            await queueForOwners(tx, tenantId, `low-stock:${occasion}`, {
              kind: 'low-stock',
              date,
              items: low.slice(0, LOW_STOCK_EMAIL_LIMIT),
              total: low.length,
            });
          }
        }
      }
      return tx.emailDelivery.findMany({
        where: {
          tenantId,
          status: 'pending',
          OR: [
            { dedupeKey: { startsWith: `daily-report:${occasion}:` } },
            { dedupeKey: { startsWith: `low-stock:${occasion}:` } },
          ],
        },
        select: { id: true },
      });
    });

    // After the commit. If this process dies here, the scheduler step adds them later.
    for (const delivery of pending) {
      await queues.addEmail({ tenantId, deliveryId: delivery.id });
    }
    return { date, emails: pending.length };
  },

  async onExhausted({ db }, data, error) {
    const { tenantId, date } = dailyReportJobSchema.parse(data);
    await db.forShop(tenantId, (tx) =>
      tx.dailyReport.updateMany({
        where: { tenantId, reportDate: toDbDate(date), status: 'pending' },
        data: { status: 'failed', error: error.message.slice(0, 500) },
      }),
    );
  },
};
