import { Prisma, type TransactionClient } from '@dokanflow/db';
import {
  calculateDailyReport,
  type DailyReport,
  type DailyReportSummary,
  dailyReportSummarySchema,
  dayRange,
  DEFAULT_REPORT_TIME_MINUTES,
  type ProductUnit,
} from '@dokanflow/shared';

/** A calendar day as Postgres `date`: midnight UTC, with no time-zone meaning. */
export const toDbDate = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
export const fromDbDate = (value: Date): string => value.toISOString().slice(0, 10);

export interface ReportPreferences {
  reportTimeMinutes: number;
  dailyReportEmail: boolean;
  lowStockEmail: boolean;
}

/** The shop's choices, or the defaults if it never made any. */
export async function loadReportPreferences(
  tx: TransactionClient,
  tenantId: string,
): Promise<ReportPreferences> {
  const row = await tx.reportSettings.findUnique({
    where: { tenantId },
    select: { reportTimeMinutes: true, dailyReportEmail: true, lowStockEmail: true },
  });
  return (
    row ?? {
      reportTimeMinutes: DEFAULT_REPORT_TIME_MINUTES,
      dailyReportEmail: true,
      lowStockEmail: true,
    }
  );
}

/**
 * Calculates one day from the sales and due payments and stores it, replacing earlier
 * figures for that day. Running it again is always safe.
 */
export async function generateDailyReport(
  tx: TransactionClient,
  input: {
    tenantId: string;
    date: string;
    timeZone: string;
    now: Date;
    /** True when this is the schedule's own run, so it is not due again. */
    scheduled: boolean;
  },
): Promise<DailyReportSummary> {
  const { tenantId, date, now } = input;
  const { start, end } = dayRange(date, input.timeZone);
  const createdAt = { gte: start, lt: end };
  const sales = await tx.sale.findMany({
    where: { tenantId, createdAt },
    select: {
      status: true,
      totalPoisha: true,
      taxPoisha: true,
      lineDiscountPoisha: true,
      saleDiscountPoisha: true,
      payments: { select: { method: true, amountPoisha: true } },
      items: {
        select: {
          productId: true,
          productName: true,
          unit: true,
          quantity: true,
          totalPoisha: true,
        },
      },
    },
    orderBy: { invoiceNo: 'asc' },
  });
  const duePayments = await tx.duePayment.findMany({
    where: { tenantId, createdAt },
    select: { amountPoisha: true },
  });
  const summary = calculateDailyReport({
    complete: now >= end,
    duePayments,
    sales: sales.map((sale) => ({
      status: sale.status,
      totalPoisha: sale.totalPoisha,
      taxPoisha: sale.taxPoisha,
      discountPoisha: sale.lineDiscountPoisha + sale.saleDiscountPoisha,
      payments: sale.payments,
      lines: sale.items,
    })),
  });

  const result = {
    status: 'ready' as const,
    summary,
    error: null,
    generatedAt: now,
    ...(input.scheduled ? { scheduledAt: now } : {}),
  };
  const reportDate = toDbDate(date);
  await tx.dailyReport.upsert({
    where: { tenantId_reportDate: { tenantId, reportDate } },
    create: { tenantId, reportDate, ...result },
    update: result,
  });
  return summary;
}

export function toDailyReport(row: {
  reportDate: Date;
  status: DailyReport['status'];
  summary: Prisma.JsonValue;
  generatedAt: Date | null;
}): DailyReport {
  return {
    date: fromDbDate(row.reportDate),
    status: row.status,
    summary: row.summary === null ? null : dailyReportSummarySchema.parse(row.summary),
    generatedAt: row.generatedAt?.toISOString() ?? null,
  };
}

export interface LowStockItem {
  name: string;
  sku: string;
  unit: ProductUnit;
  stockQuantity: number;
  lowStockThreshold: number;
}

/** Products at or below their threshold at the default branch, emptiest first. */
export async function findLowStock(
  tx: TransactionClient,
  tenantId: string,
): Promise<LowStockItem[]> {
  return tx.$queryRaw<LowStockItem[]>`
    SELECT p.name, p.sku, p.unit::text AS unit,
           COALESCE(l.quantity, 0) AS "stockQuantity",
           p.low_stock_threshold AS "lowStockThreshold"
    FROM products p
    JOIN branches b ON b.tenant_id = p.tenant_id AND b.is_default
    LEFT JOIN stock_levels l
      ON l.tenant_id = p.tenant_id AND l.product_id = p.id AND l.branch_id = b.id
    WHERE p.tenant_id = ${tenantId}::uuid
      AND p.archived_at IS NULL
      AND p.low_stock_threshold IS NOT NULL
      AND COALESCE(l.quantity, 0) <= p.low_stock_threshold
    ORDER BY COALESCE(l.quantity, 0)::numeric / GREATEST(p.low_stock_threshold, 1), p.name`;
}
