import { z } from 'zod';
import { paginatedSchema, PAGE_SIZE_MAX } from '../inventory/schemas.js';
import { productUnitSchema } from '../inventory/units.js';

const amount = z.number().int();
const count = z.number().int().min(0);

/** A real calendar day, so "2026-02-30" is refused. */
export const reportDateSchema = z.iso.date('validation.date');

export const topProductSchema = z.object({
  productId: z.uuid(),
  name: z.string(),
  unit: productUnitSchema,
  /** Base units. */
  quantity: count,
  revenuePoisha: amount,
});
export type TopProduct = z.infer<typeof topProductSchema>;

/**
 * One day's figures. Stored as JSON on `daily_reports`. Amounts are poisha and describe
 * sales made that day that are not voided; voided ones are counted separately.
 */
export const dailyReportSummarySchema = z.object({
  salesCount: count,
  /** What customers were charged, VAT included, after discounts. */
  revenuePoisha: amount,
  vatPoisha: amount,
  discountPoisha: amount,
  /** How the revenue was paid; the four add up to it. */
  payments: z.object({ cash: amount, card: amount, mobile_wallet: amount, due: amount }),
  /** Payments received that day towards earlier dues (not part of revenue). */
  duesCollectedPoisha: amount,
  duesCollectedCount: count,
  voidedCount: count,
  voidedPoisha: amount,
  topProducts: z.array(topProductSchema),
  /** False when the report was run before the day had ended. */
  complete: z.boolean(),
});
export type DailyReportSummary = z.infer<typeof dailyReportSummarySchema>;

export const jobResultStatusSchema = z.enum(['pending', 'ready', 'failed']);
export type JobResultStatus = z.infer<typeof jobResultStatusSchema>;

export const dailyReportSchema = z.object({
  /** The calendar day covered, in the shop's time zone. */
  date: reportDateSchema,
  /** pending while a requested run is in progress; the last figures stay available. */
  status: jobResultStatusSchema,
  summary: dailyReportSummarySchema.nullable(),
  generatedAt: z.iso.datetime().nullable(),
});
export type DailyReport = z.infer<typeof dailyReportSchema>;

export const dailyReportListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(10),
});
export type DailyReportListQuery = z.infer<typeof dailyReportListQuerySchema>;

export const dailyReportListResponseSchema = paginatedSchema(dailyReportSchema);
export type DailyReportListResponse = z.infer<typeof dailyReportListResponseSchema>;

export const runDailyReportRequestSchema = z.object({ date: reportDateSchema });
export type RunDailyReportRequest = z.infer<typeof runDailyReportRequestSchema>;

export const reportSettingsSchema = z.object({
  /** HH:MM on the shop's clock. */
  reportTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'validation.time'),
  dailyReportEmail: z.boolean(),
  lowStockEmail: z.boolean(),
});
export type ReportSettings = z.infer<typeof reportSettingsSchema>;

export const reportSettingsResponseSchema = reportSettingsSchema.extend({
  timeZone: z.string(),
  /** Today on the shop's clock: the latest day a report can be run for. */
  today: reportDateSchema,
});
export type ReportSettingsResponse = z.infer<typeof reportSettingsResponseSchema>;
