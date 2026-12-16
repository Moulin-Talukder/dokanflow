import { QUEUE_NAMES } from '@dokanflow/server';
import { Redis } from 'ioredis';
import type { WorkerEnv } from './env.js';

/**
 * Whether any job is waiting, using one Redis command and no database. Lets cron look
 * often (so a requested PDF does not take long) without waking a sleeping database or
 * using up a hosted Redis's monthly commands. Retries with a delay and due reports are
 * left to the regular run.
 */
export async function hasQueuedJobs(
  env: Pick<WorkerEnv, 'REDIS_URL' | 'QUEUE_PREFIX'>,
): Promise<boolean> {
  const redis = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    enableReadyCheck: false,
    connectTimeout: 10_000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  // The rejected command carries the reason; without a listener ioredis prints it twice.
  redis.on('error', () => undefined);
  try {
    await redis.connect();
    const keys = Object.values(QUEUE_NAMES).flatMap((queue) =>
      ['wait', 'prioritized'].map((list) => `${env.QUEUE_PREFIX}:${queue}:${list}`),
    );
    return (await redis.exists(...keys)) > 0;
  } finally {
    redis.disconnect();
  }
}
