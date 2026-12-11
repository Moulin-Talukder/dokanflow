import type { Job } from 'bullmq';
import { z } from 'zod';
import type { JobContext } from './context.js';

const tenantSchema = z.object({ tenantId: z.uuid() });

/** The shop a payload names, or null for system jobs and unreadable payloads. */
function tenantOf(data: unknown): string | null {
  const parsed = tenantSchema.safeParse(data);
  return parsed.success ? parsed.data.tenantId : null;
}

/**
 * The failed-job log: one row per job that has failed, updated on every further failed
 * attempt. Payloads hold only ids, so nothing sensitive ends up here.
 */
export async function recordFailure(
  { db, now }: Pick<JobContext, 'db' | 'now'>,
  job: Job,
  error: Error,
  exhausted: boolean,
): Promise<void> {
  const tenantId = tenantOf(job.data);
  const at = now();
  const jobId = job.id ?? 'unknown';
  const attempt = {
    error: `${error.name}: ${error.message}`.slice(0, 2_000),
    attempts: Math.max(1, job.attemptsMade),
    maxAttempts: Math.max(1, job.opts.attempts ?? 1),
    exhausted,
    lastFailedAt: at,
    resolvedAt: null,
  };
  const save = (shop: string | null) => {
    const where = { queue_jobId: { queue: job.queueName, jobId } };
    const create = {
      tenantId: shop,
      queue: job.queueName,
      jobId,
      name: job.name,
      data: z.json().catch(null).parse(job.data) ?? {},
      firstFailedAt: at,
      ...attempt,
    };
    return shop
      ? db.forShop(shop, (tx) => tx.failedJob.upsert({ where, create, update: attempt }))
      : db.withoutShop((tx) => tx.failedJob.upsert({ where, create, update: attempt }));
  };
  try {
    await save(tenantId);
  } catch (cause) {
    // The payload named a shop that does not exist: keep the record without one.
    if (tenantId === null) throw cause;
    await save(null);
  }
}

/** A later attempt worked: keep the row, marked as resolved. */
export async function recordRecovery(
  { db, now }: Pick<JobContext, 'db' | 'now'>,
  job: Job,
): Promise<void> {
  const tenantId = tenantOf(job.data);
  const where = { queue: job.queueName, jobId: job.id ?? 'unknown' };
  const data = { resolvedAt: now(), exhausted: false };
  await (tenantId
    ? db.forShop(tenantId, (tx) => tx.failedJob.updateMany({ where, data }))
    : db.withoutShop((tx) => tx.failedJob.updateMany({ where, data })));
}
