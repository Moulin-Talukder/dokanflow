import { calculateSale } from '@dokanflow/shared';
import { describe, expect, it } from 'vitest';
import {
  buildDemoPlan,
  DEMO_CUSTOMERS,
  DEMO_DAYS,
  DEMO_PRODUCTS,
  lineAmount,
  seededRandom,
  tenderFor,
} from './demo-plan.js';
import { dhakaMidnight } from './demo-seeder.js';

const FULL_DAY = 23 * 60;
const products = new Map(DEMO_PRODUCTS.map((p) => [p.key, p]));

function saleTotal(lines: { product: string; quantity: number }[]): number {
  return lines.reduce((sum, l) => {
    const product = products.get(l.product);
    if (!product) throw new Error(l.product);
    return sum + lineAmount(product, l.quantity);
  }, 0);
}

describe('buildDemoPlan', () => {
  const plan = buildDemoPlan({ todayMinutes: FULL_DAY });

  it('is deterministic', () => {
    expect(buildDemoPlan({ todayMinutes: FULL_DAY })).toEqual(plan);
  });

  it('covers 30 days of trading in time order', () => {
    const sales = plan.filter((e) => e.kind === 'sale');
    expect(sales.length).toBeGreaterThan(DEMO_DAYS * 8);
    const days = new Set(sales.map((s) => Math.floor(s.at / 1440)));
    expect(days.size).toBe(DEMO_DAYS);
    expect(plan.map((e) => e.at)).toEqual([...plan.map((e) => e.at)].sort((a, b) => a - b));
  });

  it('never sells more than is in stock', () => {
    const stock = new Map(DEMO_PRODUCTS.map((p) => [p.key, p.openingStock]));
    for (const event of plan) {
      if (event.kind === 'restock') {
        for (const p of DEMO_PRODUCTS) stock.set(p.key, (stock.get(p.key) ?? 0) + p.restock);
      } else if (event.kind === 'sale') {
        for (const line of event.lines) {
          const left = (stock.get(line.product) ?? 0) - line.quantity;
          expect(left).toBeGreaterThanOrEqual(0);
          stock.set(line.product, left);
        }
      }
    }
  });

  it('keeps dues within credit limits and collections within what is owed', () => {
    const owed = new Map<string, number>();
    for (const event of plan) {
      if (event.kind === 'sale' && event.payment.method !== 'cash' && event.customer) {
        const due =
          event.payment.method === 'due'
            ? saleTotal(event.lines)
            : event.payment.method === 'cash_and_due'
              ? event.payment.duePoisha
              : 0;
        const balance = (owed.get(event.customer) ?? 0) + due;
        const limit = DEMO_CUSTOMERS.find((c) => c.key === event.customer)?.creditLimitPoisha;
        if (limit !== null && limit !== undefined) expect(balance).toBeLessThanOrEqual(limit);
        owed.set(event.customer, balance);
      } else if (event.kind === 'collection') {
        const balance = (owed.get(event.customer) ?? 0) - event.amountPoisha;
        expect(balance).toBeGreaterThanOrEqual(0);
        owed.set(event.customer, balance);
      }
    }
    // Some customers still owe at the end, so the dues list is not empty.
    expect([...owed.values()].filter((v) => v > 0).length).toBeGreaterThanOrEqual(3);
  });

  it('puts dues only on customers who buy on credit', () => {
    for (const event of plan) {
      if (event.kind !== 'sale') continue;
      if (event.payment.method === 'due' || event.payment.method === 'cash_and_due') {
        expect(DEMO_CUSTOMERS.find((c) => c.key === event.customer)?.usesCredit).toBe(true);
      }
    }
  });

  it('puts nothing after the current time on the last day', () => {
    const early = buildDemoPlan({ todayMinutes: 11 * 60 });
    const lastDay = (DEMO_DAYS - 1) * 1440;
    for (const event of early) {
      if (event.at >= lastDay) expect(event.at - lastDay).toBeLessThan(11 * 60);
    }
  });
});

describe('demo helpers', () => {
  it('lineAmount matches calculateSale for loose and packed goods', () => {
    for (const p of DEMO_PRODUCTS) {
      for (const quantity of p.buys) {
        const result = calculateSale(
          [
            {
              unit: p.unit,
              quantity,
              unitPricePoisha: p.pricePoisha,
              vatRateBp: p.vatRateBp,
              discount: null,
            },
          ],
          null,
        );
        expect(result.ok && result.totals.totalPoisha).toBe(lineAmount(p, quantity));
      }
    }
  });

  it('tenders whole notes at or above the amount', () => {
    const random = seededRandom(1);
    for (const total of [1, 9_999, 10_000, 123_450]) {
      const tendered = tenderFor(total, random);
      expect(tendered).toBeGreaterThanOrEqual(total);
      expect(tendered % 10_000).toBe(0);
    }
  });

  it('dhakaMidnight is midnight in UTC+6', () => {
    // 2026-11-28 03:00 in Dhaka is 2026-11-27 21:00 UTC.
    const now = new Date('2026-11-27T21:00:00Z');
    expect(dhakaMidnight(now, 0).toISOString()).toBe('2026-11-27T18:00:00.000Z');
    expect(dhakaMidnight(now, 1).toISOString()).toBe('2026-11-26T18:00:00.000Z');
  });
});
