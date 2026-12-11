import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import { enqueueDueJobs } from './scheduler.js';
import type { WorkerApp } from './worker.js';

export interface RunOnceResult {
  /** False when the time ran out first; the rest waits for the next run. */
  drained: boolean;
  failures: number;
}

/**
 * The one-shot mode, for hosting without long-running processes: add what is due, work
 * through every job that can run now (including the ones those jobs add), and stop. A
 * failed job's retry has a delay, so it is picked up by a later run once that has passed.
 * Runs may overlap with each other or with the long-running worker.
 */
export async function runOnce(
  app: WorkerApp,
  logger: Logger,
  maxSeconds: number,
): Promise<RunOnceResult> {
  const deadline = Date.now() + maxSeconds * 1000;
  let schedulingFailed = false;
  try {
    await enqueueDueJobs(app.context);
  } catch (error) {
    // Already queued work should still be done.
    schedulingFailed = true;
    logger.error({ err: error }, 'Scheduling failed');
  }
  await app.start();

  // A finishing job may add others, so the queues must be empty twice in a row.
  let quietChecks = 0;
  while (quietChecks < 2 && Date.now() < deadline) {
    quietChecks = (await app.countDueJobs()) === 0 ? quietChecks + 1 : 0;
    if (quietChecks < 2) await sleep(200);
  }
  return { drained: quietChecks >= 2, failures: app.failures() + (schedulingFailed ? 1 : 0) };
}
