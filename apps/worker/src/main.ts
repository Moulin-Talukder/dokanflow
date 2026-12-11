/** The long-running worker: takes jobs as they come and checks for due work regularly. */
import { bootstrap } from './bootstrap.js';
import { createWorkerApp } from './worker.js';

const { env, logger } = bootstrap();
const app = await createWorkerApp(env, logger);
await app.start();
await app.startScheduler(env.SCHEDULER_INTERVAL_SECONDS);

let shuttingDown = false;
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down, waiting for running jobs');
  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out, exiting');
    process.exit(1);
  }, 30_000);
  forceExit.unref();
  try {
    await app.close();
    logger.info('Shutdown complete');
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'Error during shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', (signal) => void shutdown(signal));
process.on('SIGINT', (signal) => void shutdown(signal));
