import type { ProductUnit } from '../inventory/units.js';
import type { PaymentMethod, SaleStatus } from '../sales/schemas.js';
import type { DailyReportSummary, TopProduct } from './schemas.js';

/** A day's rows, already limited to one shop and one calendar day. */
export interface DailyReportInput {
  sales: readonly {
    status: SaleStatus;
    totalPoisha: number;
    taxPoisha: number;
    /** Line discounts plus the whole-sale discount. */
    discountPoisha: number;
    payments: readonly { method: PaymentMethod; amountPoisha: number }[];
    lines: readonly {
      productId: string;
      productName: string;
      unit: ProductUnit;
      quantity: number;
      totalPoisha: number;
    }[];
  }[];
  duePayments: readonly { amountPoisha: number }[];
  complete: boolean;
}

export const TOP_PRODUCTS_LIMIT = 5;

/**
 * Adds up a day. Every figure is a plain sum of integers already stored on the sales,
 * so the report always agrees with the invoices. A sale voided later no longer counts
 * as revenue: it moves to the voided figures the next time the day is calculated.
 */
export function calculateDailyReport(input: DailyReportInput): DailyReportSummary {
  const summary: DailyReportSummary = {
    salesCount: 0,
    revenuePoisha: 0,
    vatPoisha: 0,
    discountPoisha: 0,
    payments: { cash: 0, card: 0, mobile_wallet: 0, due: 0 },
    duesCollectedPoisha: input.duePayments.reduce((sum, p) => sum + p.amountPoisha, 0),
    duesCollectedCount: input.duePayments.length,
    voidedCount: 0,
    voidedPoisha: 0,
    topProducts: [],
    complete: input.complete,
  };
  const products = new Map<string, TopProduct>();

  for (const sale of input.sales) {
    if (sale.status === 'voided') {
      summary.voidedCount += 1;
      summary.voidedPoisha += sale.totalPoisha;
      continue;
    }
    summary.salesCount += 1;
    summary.revenuePoisha += sale.totalPoisha;
    summary.vatPoisha += sale.taxPoisha;
    summary.discountPoisha += sale.discountPoisha;
    for (const payment of sale.payments) {
      summary.payments[payment.method] += payment.amountPoisha;
    }
    for (const line of sale.lines) {
      const product = products.get(line.productId);
      if (product) {
        product.quantity += line.quantity;
        product.revenuePoisha += line.totalPoisha;
      } else {
        products.set(line.productId, {
          productId: line.productId,
          name: line.productName,
          unit: line.unit,
          quantity: line.quantity,
          revenuePoisha: line.totalPoisha,
        });
      }
    }
  }

  // Highest revenue first; names break ties so the same day always gives the same list.
  summary.topProducts = [...products.values()]
    .sort((a, b) => b.revenuePoisha - a.revenuePoisha || a.name.localeCompare(b.name))
    .slice(0, TOP_PRODUCTS_LIMIT);
  return summary;
}

/** Nothing happened that day, so there is nothing worth emailing. */
export function isQuietDay(summary: DailyReportSummary): boolean {
  return summary.salesCount + summary.voidedCount + summary.duesCollectedCount === 0;
}
