import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type DailyReportJob, type InvoicePdfJob, JobQueues } from '@dokanflow/server';
import { APP_CONFIG } from '../config/config.module.js';
import type { ApiEnv } from '../config/env.js';
import { RedisService } from '../infra/redis.service.js';

export const FILE_STORAGE = Symbol('FILE_STORAGE');

/**
 * Hands work to the worker. Call it after the request's row is committed as "pending":
 * if Redis is down the job is not lost, because the worker's scheduler adds a job for
 * any row that stays pending. So a failure here is logged, not returned to the caller.
 */
@Injectable()
export class JobProducer implements OnModuleDestroy {
  private readonly logger = new Logger(JobProducer.name);
  readonly queues: JobQueues;

  constructor(redis: RedisService, @Inject(APP_CONFIG) config: ApiEnv) {
    this.queues = new JobQueues(redis.client, {
      prefix: config.QUEUE_PREFIX,
      attempts: config.JOB_ATTEMPTS,
      backoffMs: config.JOB_BACKOFF_MS,
    });
    for (const queue of this.queues.all) {
      // Connection errors are already logged by RedisService.
      queue.on('error', () => undefined);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queues.close().catch(() => undefined);
  }

  invoicePdf(job: InvoicePdfJob): Promise<void> {
    return this.add('invoice-pdf', this.queues.addInvoicePdf(job));
  }

  dailyReport(job: DailyReportJob): Promise<void> {
    return this.add('daily-report', this.queues.addDailyReport(job));
  }

  private async add(name: string, adding: Promise<void>): Promise<void> {
    try {
      await adding;
    } catch (error) {
      this.logger.warn({ err: error, job: name }, 'Could not queue a job; the worker will add it');
    }
  }
}
