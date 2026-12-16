import type { FileStorage, JobQueues } from '@dokanflow/server';
import type { Logger } from 'pino';
import type { WorkerDb } from './db.js';
import type { Mailer } from './email/mailer.js';

/** What every job handler gets. Tests swap the mailer, the storage or the clock. */
export interface JobContext {
  db: WorkerDb;
  queues: JobQueues;
  storage: FileStorage;
  mailer: Mailer;
  logger: Logger;
  now: () => Date;
  settings: {
    webUrl: string;
    production: boolean;
    /** False: emails are marked skipped instead of being sent. */
    emailEnabled: boolean;
    /** Null unless demo mode is on. */
    demoResetHours: number | null;
  };
}

/** One kind of job: check the payload, do the work, and tidy up if it never succeeds. */
export interface JobHandler {
  run(context: JobContext, data: unknown): Promise<unknown>;
  /** Called once no retry is left, so nothing stays "pending" for ever. */
  onExhausted?(context: JobContext, data: unknown, error: Error): Promise<void>;
}
