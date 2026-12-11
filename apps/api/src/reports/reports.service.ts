import { Injectable, NotFoundException } from '@nestjs/common';
import { type TransactionClient, withDbContext } from '@dokanflow/db';
import { fromDbDate, loadReportPreferences, toDailyReport, toDbDate } from '@dokanflow/server';
import {
  type DailyReport,
  type DailyReportListQuery,
  type DailyReportListResponse,
  localDateTime,
  minutesToTime,
  type ReportSettings,
  type ReportSettingsResponse,
  timeToMinutes,
  validationMessageEn,
} from '@dokanflow/shared';
import type { AuthContext } from '../auth/auth-context.js';
import { RequestValidationException } from '../common/request-validation.exception.js';
import { PrismaService } from '../infra/prisma.service.js';
import { JobProducer } from '../jobs/job-producer.js';

/** While a run is this recent, asking again joins it instead of starting (and emailing) another. */
const JOIN_WITHIN_MS = 2 * 60_000;

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobProducer,
  ) {}

  async list(auth: AuthContext, query: DailyReportListQuery): Promise<DailyReportListResponse> {
    const where = { tenantId: auth.tenantId };
    return withDbContext(this.prisma.client, auth, async (tx) => {
      const rows = await tx.dailyReport.findMany({
        where,
        orderBy: { reportDate: 'desc' },
        take: query.pageSize,
        skip: (query.page - 1) * query.pageSize,
      });
      const total = await tx.dailyReport.count({ where });
      return {
        items: rows.map(toDailyReport),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  async get(auth: AuthContext, date: string): Promise<DailyReport> {
    const row = await withDbContext(this.prisma.client, auth, (tx) =>
      tx.dailyReport.findUnique({
        where: {
          tenantId_reportDate: { tenantId: auth.tenantId, reportDate: toDbDate(date) },
        },
      }),
    );
    if (!row) throw new NotFoundException('There is no report for this day');
    return toDailyReport(row);
  }

  /** Starts a report for any day up to today; the worker calculates and emails it. */
  async run(auth: AuthContext, date: string): Promise<DailyReport> {
    const { tenantId } = auth;
    const { row, started } = await withDbContext(this.prisma.client, auth, async (tx) => {
      const now = new Date();
      if (date > localDateTime(now, await this.timeZone(tx, tenantId)).date) {
        throw new RequestValidationException([
          { path: 'date', message: validationMessageEn('validation.dateFuture') },
        ]);
      }
      const reportDate = toDbDate(date);
      const key = { tenantId_reportDate: { tenantId, reportDate } };
      await tx.dailyReport.createMany({ data: [{ tenantId, reportDate }], skipDuplicates: true });
      await tx.$queryRaw`
        SELECT 1 FROM daily_reports
        WHERE tenant_id = ${tenantId}::uuid AND report_date = ${reportDate}::date
        FOR UPDATE`;
      const current = await tx.dailyReport.findUniqueOrThrow({ where: key });
      const running =
        current.status === 'pending' &&
        current.requestedAt !== null &&
        now.getTime() - current.requestedAt.getTime() < JOIN_WITHIN_MS;
      if (running) return { row: current, started: false };
      const updated = await tx.dailyReport.update({
        where: key,
        data: {
          status: 'pending',
          error: null,
          requestNo: { increment: 1 },
          requestedAt: now,
          requestedByUserId: auth.userId,
        },
      });
      return { row: updated, started: true };
    });
    if (started) {
      await this.jobs.dailyReport({
        tenantId,
        date: fromDbDate(row.reportDate),
        requestNo: row.requestNo,
      });
    }
    return toDailyReport(row);
  }

  async settings(auth: AuthContext): Promise<ReportSettingsResponse> {
    return withDbContext(this.prisma.client, auth, (tx) => this.readSettings(tx, auth.tenantId));
  }

  async updateSettings(auth: AuthContext, input: ReportSettings): Promise<ReportSettingsResponse> {
    const { tenantId } = auth;
    const values = {
      reportTimeMinutes: timeToMinutes(input.reportTime),
      dailyReportEmail: input.dailyReportEmail,
      lowStockEmail: input.lowStockEmail,
    };
    return withDbContext(this.prisma.client, auth, async (tx) => {
      await tx.reportSettings.upsert({
        where: { tenantId },
        create: { tenantId, ...values },
        update: values,
      });
      return this.readSettings(tx, tenantId);
    });
  }

  private async readSettings(
    tx: TransactionClient,
    tenantId: string,
  ): Promise<ReportSettingsResponse> {
    const { reportTimeMinutes, ...emails } = await loadReportPreferences(tx, tenantId);
    const timeZone = await this.timeZone(tx, tenantId);
    return {
      reportTime: minutesToTime(reportTimeMinutes),
      ...emails,
      timeZone,
      today: localDateTime(new Date(), timeZone).date,
    };
  }

  private async timeZone(tx: TransactionClient, tenantId: string): Promise<string> {
    const { timezone } = await tx.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { timezone: true },
    });
    return timezone;
  }
}
