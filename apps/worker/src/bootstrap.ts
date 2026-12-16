import { loadEnvFile } from '@dokanflow/server';
import { type Logger, pino } from 'pino';
import { parseWorkerEnv, type WorkerEnv } from './env.js';

/** Reads and checks the configuration, or explains what is wrong and exits. */
export function bootstrap(): { env: WorkerEnv; logger: Logger } {
  let env: WorkerEnv;
  try {
    loadEnvFile();
    env = parseWorkerEnv(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  const logger = pino({
    level: env.LOG_LEVEL,
    base: { service: 'worker' },
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
      : {}),
  });
  return { env, logger };
}
