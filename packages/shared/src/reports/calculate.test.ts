import { describe, expect, it } from 'vitest';
import { calculateDailyReport, type DailyReportInput, isQuietDay } from './calculate.js';
import { dailyReportSummarySchema } from './schemas.js';

type Sale = DailyReportInput['sales'][number];
const RICE = '0b6f1c8e-9a1d-4a53-8f0e-5e2b4d3c2a10';
const SOAP = '1b6f1c8e-9a1d-4a53-8f0e-5e2b4d3c2a10';

const sale = (overrides: Partial<Sale> = {}): Sale => ({
  status: 'completed',
  totalPoisha: 10_000,
  taxPoisha: 698,
  discountPoisha: 500,
  payments: [{ method: 'cash', amountPoisha: 10_000 }],
  lines: [
    { productId: SOAP, productName: 'Soap', unit: 'piece', quantity: 2, totalPoisha: 10_000 },
  ],
  ...overrides,
});

describe('calculateDailyReport', () => {
  it('adds up sales, VAT, discounts and how they were paid', () => {
    const report = calculateDailyReport({
      complete: true,
      duePayments: [{ amountPoisha: 3_000 }, { amountPoisha: 2_500 }],
      sales: [
        sale(),
        sale({
          totalPoisha: 7_801,
          taxPoisha: 0,
          discountPoisha: 0,
          payments: [
            { method: 'cash', amountPoisha: 2_000 },
            { method: 'mobile_wallet', amountPoisha: 1_000 },
            { method: 'due', amountPoisha: 4_801 },
          ],
          lines: [
            {
              productId: RICE,
              productName: 'Rice',
              unit: 'gram',
              quantity: 1_000,
              totalPoisha: 7_801,
            },
          ],
        }),
      ],
    });
    expect(report).toMatchObject({
      salesCount: 2,
      revenuePoisha: 17_801,
      vatPoisha: 698,
      discountPoisha: 500,
      payments: { cash: 12_000, card: 0, mobile_wallet: 1_000, due: 4_801 },
      duesCollectedPoisha: 5_500,
      duesCollectedCount: 2,
    });
    const { cash, card, mobile_wallet, due } = report.payments;
    expect(cash + card + mobile_wallet + due).toBe(report.revenuePoisha);
    expect(dailyReportSummarySchema.parse(report)).toEqual(report);
  });

  it('counts voided sales separately and leaves them out of every other figure', () => {
    const report = calculateDailyReport({
      complete: true,
      duePayments: [],
      sales: [sale(), sale({ status: 'voided', totalPoisha: 99_900 })],
    });
    expect(report).toMatchObject({
      salesCount: 1,
      revenuePoisha: 10_000,
      voidedCount: 1,
      voidedPoisha: 99_900,
    });
    expect(report.topProducts[0]?.quantity).toBe(2);
  });

  it('ranks the top five products by revenue across sales', () => {
    const line = (n: number, totalPoisha: number) => ({
      productId: `${String(n)}b6f1c8e-9a1d-4a53-8f0e-5e2b4d3c2a10`,
      productName: `P${String(n)}`,
      unit: 'piece' as const,
      quantity: 1,
      totalPoisha,
    });
    const report = calculateDailyReport({
      complete: true,
      duePayments: [],
      sales: [
        sale({ lines: [line(1, 100), line(2, 900), line(3, 300), line(4, 400)] }),
        sale({ lines: [line(1, 600), line(5, 500), line(6, 300)] }),
      ],
    });
    // P1 sells in both sales (700); P3 and P6 tie on 300, so the name decides.
    expect(report.topProducts.map((p) => [p.name, p.quantity, p.revenuePoisha])).toEqual([
      ['P2', 1, 900],
      ['P1', 2, 700],
      ['P5', 1, 500],
      ['P4', 1, 400],
      ['P3', 1, 300],
    ]);
  });

  it('reports an empty day as zeros, and calls it quiet', () => {
    const empty = calculateDailyReport({ complete: true, duePayments: [], sales: [] });
    expect(empty).toMatchObject({ salesCount: 0, revenuePoisha: 0, topProducts: [] });
    expect(isQuietDay(empty)).toBe(true);
    const collected = calculateDailyReport({
      complete: true,
      duePayments: [{ amountPoisha: 1 }],
      sales: [],
    });
    expect(isQuietDay(collected)).toBe(false);
  });
});
