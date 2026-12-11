import { type JobsOptions, Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { reportDateSchema } from '@dokanflow/shared';
import { z } from 'zod';

/**
 * The queues, what each job carries, and how it is identified. Payloads hold ids only:
 * the worker reads the data itself, in the shop's RLS context. Job ids are fixed by
 * what the job does, so adding the same work twice leaves one job.
 */
export const QUEUE_NAMES = {
  /** Infrastructure: ping, the scheduler step and the demo reset. No shop in the payload. */
  system: 'system',
  documents: 'documents',
  reports: 'reports',
  emails: 'emails',
} as const;
export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const invoicePdfJobSchema = z.object({
  tenantId: z.uuid(),
  documentId: z.uuid(),
  generation: z.number().int().min(1),
});
export type InvoicePdfJob = z.infer<typeof invoicePdfJobSchema>;

export const dailyReportJobSchema = z.object({
  tenantId: z.uuid(),
  date: reportDateSchema,
  /** The owner's request number, or null for the scheduled run. */
  requestNo: z.number().int().min(1).nullable(),
});
export type DailyReportJob = z.infer<typeof dailyReportJobSchema>;

export const emailJobSchema = z.object({ tenantId: z.uuid(), deliveryId: z.uuid() });
export type EmailJob = z.infer<typeof emailJobSchema>;

export const demoResetJobSchema = z.object({ slot: z.iso.datetime() });
export type DemoResetJob = z.infer<typeof demoResetJobSchema>;

/** BullMQ refuses ":" in custom ids, so parts are joined with "-". */
export const jobIds = {
  invoicePdf: (job: InvoicePdfJob) => `invoice-pdf-${job.documentId}-${String(job.generation)}`,
  dailyReport: (job: DailyReportJob) =>
    `daily-report-${job.tenantId}-${job.date}-${job.requestNo === null ? 'scheduled' : `r${String(job.requestNo)}`}`,
  email: (job: EmailJob) => `email-${job.deliveryId}`,
  demoReset: (job: DemoResetJob) => `demo-reset-${String(Date.parse(job.slot))}`,
};

export interface JobQueueOptions {
  /** Prefix of every Redis key. Tests use their own. */
  prefix: string;
  /** Tries per job, including the first. */
  attempts: number;
  /** First retry delay; it doubles each time. */
  backoffMs: number;
}

const DAY_SECONDS = 24 * 60 * 60;

/** Adds jobs. Used by the API and by the worker itself. */
export class JobQueues {
  readonly system: Queue;
  readonly documents: Queue;
  readonly reports: Queue;
  readonly emails: Queue;

  constructor(connection: Redis, options: JobQueueOptions) {
    const defaultJobOptions: JobsOptions = {
      attempts: options.attempts,
      backoff: { type: 'exponential', delay: options.backoffMs },
      // Finished jobs stay a while, so their ids keep blocking duplicates. Postgres
      // remembers for longer: handlers check there before doing anything twice.
      removeOnComplete: { age: 2 * DAY_SECONDS, count: 5_000 },
      removeOnFail: { age: 14 * DAY_SECONDS, count: 5_000 },
    };
    const queue = (name: QueueName) =>
      new Queue(name, { connection, prefix: options.prefix, defaultJobOptions });
    this.system = queue(QUEUE_NAMES.system);
    this.documents = queue(QUEUE_NAMES.documents);
    this.reports = queue(QUEUE_NAMES.reports);
    this.emails = queue(QUEUE_NAMES.emails);
  }

  get all(): readonly Queue[] {
    return [this.system, this.documents, this.reports, this.emails];
  }

  async addInvoicePdf(job: InvoicePdfJob): Promise<void> {
    await this.documents.add('invoice-pdf', job, { jobId: jobIds.invoicePdf(job) });
  }

  async addDailyReport(job: DailyReportJob): Promise<void> {
    await this.reports.add('daily-report', job, { jobId: jobIds.dailyReport(job) });
  }

  async addEmail(job: EmailJob): Promise<void> {
    await this.emails.add('email', job, { jobId: jobIds.email(job) });
  }

  async addDemoReset(job: DemoResetJob): Promise<void> {
    await this.system.add('demo-reset', job, { jobId: jobIds.demoReset(job) });
  }

  async close(): Promise<void> {
    await Promise.all(this.all.map((queue) => queue.close()));
  }
}
