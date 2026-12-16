/**
 * `pnpm jobs:run-once`: does everything that is due, then exits. For cron. Exits with 1
 * only when it could not run at all; failed jobs are in the log and are retried later.
 *
 * `--if-queued`: exits at once, without touching the database, unless a job is waiting.
 * Meant to run every few minutes between the regular runs.
 */
import { bootstrap } from './bootstrap.js';
import { hasQueuedJobs } from './has-queued-jobs.js';
import { runOnce } from './run-once.js';
import { createWorkerApp } from './worker.js';

const { env, logger } = bootstrap();

// Even if Redis never answers, a cron job must not pile up processes.
const giveUp = setTimeout(
  () => {
    logger.error('Timed out, exiting');
    process.exit(1);
  },
  (env.RUN_ONCE_MAX_SECONDS + 60) * 1000,
);
giveUp.unref();

try {
  if (process.argv.includes('--if-queued') && !(await hasQueuedJobs(env))) {
    logger.debug('Nothing is queued');
    process.exit(0);
  }
  const app = await createWorkerApp(env, logger);
  try {
    const result = await runOnce(app, logger, env.RUN_ONCE_MAX_SECONDS);
    logger.info(result, result.drained ? 'All due jobs processed' : 'Out of time, stopping');
  } finally {
    await app.close();
  }
  process.exit(0);
} catch (error) {
  logger.error({ err: error }, 'The one-shot run failed');
  process.exit(1);
}
