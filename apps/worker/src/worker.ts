import {
  JobQueues,
  LocalDiskStorage,
  QUEUE_NAMES,
  type QueueName,
  resolveStorageDir,
} from '@dokanflow/server';
import { type Job, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import type { JobContext, JobHandler } from './context.js';
import { WorkerDb } from './db.js';
import { SmtpMailer } from './email/mailer.js';
import type { WorkerEnv } from './env.js';
import { recordFailure, recordRecovery } from './failed-jobs.js';
import { dailyReportHandler } from './jobs/daily-report.js';
import { demoResetHandler } from './jobs/demo-reset.js';
import { emailHandler } from './jobs/email.js';
import { invoicePdfHandler } from './jobs/invoice-pdf.js';
import { answerPing } from './jobs/system.js';
import { enqueueDueJobs } from './scheduler.js';

const SCHEDULER_JOB = 'enqueue-due-jobs';

const HANDLERS: Readonly<Record<QueueName, Readonly<Partial<Record<string, JobHandler>>>>> = {
  [QUEUE_NAMES.system]: {
    ping: { run: ({ now }, data) => Promise.resolve(answerPing(data, now())) },
    [SCHEDULER_JOB]: { run: (context) => enqueueDueJobs(context) },
    'demo-reset': demoResetHandler,
  },
  [QUEUE_NAMES.documents]: { 'invoice-pdf': invoicePdfHandler },
  [QUEUE_NAMES.reports]: { 'daily-report': dailyReportHandler },
  [QUEUE_NAMES.emails]: { email: emailHandler },
};

export interface WorkerApp {
  context: JobContext;
  /** Starts taking jobs from every queue. */
  start(): Promise<void>;
  /** Keeps looking for due work every `seconds`, for the long-running worker. */
  startScheduler(seconds: number): Promise<void>;
  /** Jobs that are running, waiting, or whose retry or delay is due by now. */
  countDueJobs(): Promise<number>;
  /** Failed attempts seen by this process. */
  failures(): number;
  /** Stops taking jobs, waits for running ones, then closes every connection. */
  close(): Promise<void>;
}

/**
 * Connects to Postgres and Redis and returns the worker, not yet taking jobs. Both run
 * modes (main.ts and run-once.ts) and the tests use it.
 */
export async function createWorkerApp(
  env: WorkerEnv,
  logger: Logger,
  overrides: Partial<Pick<JobContext, 'mailer' | 'storage' | 'now'>> = {},
): Promise<WorkerApp> {
  const db = new WorkerDb(env.DATABASE_URL, env.DATABASE_POOL_MAX);
  let connection: Redis | undefined;
  try {
    await db.connect();
    // BullMQ workers block on Redis and must retry forever while disconnected.
    connection = new Redis(env.REDIS_URL, {
      connectionName: 'dokanflow-worker',
      maxRetriesPerRequest: null,
    });
    connection.on('error', (error) => {
      logger.error({ err: error }, 'Redis connection error');
    });
  } catch (error) {
    await db.close();
    throw error;
  }
  const redis = connection;

  const queues = new JobQueues(redis, {
    prefix: env.QUEUE_PREFIX,
    attempts: env.JOB_ATTEMPTS,
    backoffMs: env.JOB_BACKOFF_MS,
  });
  const context: JobContext = {
    db,
    queues,
    storage: overrides.storage ?? new LocalDiskStorage(resolveStorageDir(env.STORAGE_DIR)),
    mailer: overrides.mailer ?? new SmtpMailer(env),
    now: overrides.now ?? (() => new Date()),
    logger,
    settings: {
      webUrl: env.WEB_PUBLIC_URL,
      production: env.NODE_ENV === 'production',
      emailEnabled: env.EMAIL_ENABLED,
      demoResetHours: env.DEMO_ENABLED ? env.DEMO_RESET_HOURS : null,
    },
  };

  let workers: Worker[] = [];
  let failures = 0;
  // Writes to the failed-job log, finished before the process may exit.
  const bookkeeping = new Set<Promise<void>>();
  const track = (work: Promise<void>) => {
    const done = work
      .catch((error: unknown) => {
        logger.error({ err: error }, 'Could not update the failed-job log');
      })
      .finally(() => bookkeeping.delete(done));
    bookkeeping.add(done);
  };

  const handlerOf = (queue: QueueName, name: string) => HANDLERS[queue][name];

  const process = (queue: QueueName) => async (job: Job) => {
    const handler = handlerOf(queue, job.name);
    if (!handler) throw new UnrecoverableError(`Unknown job "${job.name}" on queue "${queue}"`);
    try {
      return await handler.run(context, job.data);
    } catch (error) {
      // A payload that does not parse will not parse next time either.
      if (error instanceof ZodError) {
        throw new UnrecoverableError(`Invalid job data: ${error.message}`);
      }
      throw error;
    }
  };

  const onFailed = async (queue: QueueName, job: Job, error: Error) => {
    const exhausted =
      error instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
    await recordFailure(context, job, error, exhausted);
    if (exhausted) {
      const handler = handlerOf(queue, job.name);
      // An unreadable payload names nothing to tidy up.
      await handler?.onExhausted?.(context, job.data, error).catch((cause: unknown) => {
        if (!(cause instanceof ZodError)) throw cause;
      });
    }
  };

  return {
    context,

    async start() {
      workers = Object.values(QUEUE_NAMES).map((queue) => {
        const worker = new Worker(queue, process(queue), {
          connection: redis,
          prefix: env.QUEUE_PREFIX,
          // Scheduling and resets run one at a time.
          concurrency: queue === QUEUE_NAMES.system ? 1 : env.WORKER_CONCURRENCY,
        });
        worker.on('completed', (job) => {
          logger.debug({ queue, jobId: job.id, name: job.name }, 'Job completed');
          if (job.attemptsMade > 1) track(recordRecovery(context, job));
        });
        worker.on('failed', (job, error) => {
          failures += 1;
          logger.error(
            { queue, jobId: job?.id, name: job?.name, attempt: job?.attemptsMade, err: error },
            'Job failed',
          );
          if (job) track(onFailed(queue, job, error));
        });
        worker.on('error', (error) => {
          logger.error({ queue, err: error }, 'Worker error');
        });
        return worker;
      });
      await Promise.all(workers.map((worker) => worker.waitUntilReady()));
      logger.info(
        { queues: Object.values(QUEUE_NAMES), concurrency: env.WORKER_CONCURRENCY },
        'Worker ready',
      );
    },

    async startScheduler(seconds) {
      await queues.system.upsertJobScheduler(
        SCHEDULER_JOB,
        { every: seconds * 1000 },
        {
          name: SCHEDULER_JOB,
          opts: { attempts: 1, removeOnComplete: { count: 10 }, removeOnFail: { count: 50 } },
        },
      );
    },

    async countDueJobs() {
      // BullMQ scores delayed jobs by due time × 0x1000.
      const dueBefore = (Date.now() + 1) * 0x1000;
      let total = 0;
      for (const queue of queues.all) {
        const counts = await queue.getJobCounts('active', 'waiting', 'prioritized');
        total += Object.values(counts).reduce((sum, count) => sum + count, 0);
        total += await redis.zcount(queue.toKey('delayed'), 0, dueBefore);
      }
      return total;
    },

    failures: () => failures,

    async close() {
      await Promise.all(workers.map((worker) => worker.close()));
      await Promise.all(bookkeeping);
      await queues.close();
      await db.close();
      await redis.quit();
    },
  };
}
