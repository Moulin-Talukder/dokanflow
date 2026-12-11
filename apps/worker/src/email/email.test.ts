import { describe, expect, it } from 'vitest';
import { classifyFailure } from './mailer.js';
import { type EmailPayload, renderEmail } from './templates.js';

const report: EmailPayload = {
  kind: 'daily-report',
  date: '2026-12-10',
  summary: {
    salesCount: 2,
    revenuePoisha: 123_456,
    vatPoisha: 4_000,
    discountPoisha: 500,
    payments: { cash: 100_000, card: 0, mobile_wallet: 0, due: 23_456 },
    duesCollectedPoisha: 7_000,
    duesCollectedCount: 1,
    voidedCount: 0,
    voidedPoisha: 0,
    topProducts: [
      {
        productId: '0b6f1c8e-9a1d-4a53-8f0e-5e2b4d3c2a10',
        name: '<b>Rice</b>',
        unit: 'gram',
        quantity: 2_500,
        revenuePoisha: 19_500,
      },
    ],
    complete: true,
  },
};

describe('renderEmail', () => {
  it('shows the day’s figures in both text and HTML', () => {
    const email = renderEmail(report, 'Rahman & Sons', 'https://shop.example');
    expect(email.subject).toBe('Rahman & Sons: ৳1,234.56 from 2 sales on 10 Dec 2026');
    for (const part of [email.text, email.html]) {
      expect(part).toContain('৳1,234.56');
      expect(part).toContain('৳234.56');
      expect(part).toContain('2.5 kg');
      expect(part).toContain('https://shop.example/app/reports?date=2026-12-10');
    }
  });

  it('escapes names a shop typed in', () => {
    const { html } = renderEmail(report, '<script>alert(1)</script>', 'https://shop.example');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>Rice</b>');
    expect(html).toContain('&lt;b&gt;Rice&lt;/b&gt;');
  });

  it('lists low stock, and says when there is more', () => {
    const item = {
      name: 'Mojo',
      sku: 'MOJ',
      unit: 'piece',
      stockQuantity: 0,
      lowStockThreshold: 24,
    } as const;
    const email = renderEmail(
      { kind: 'low-stock', date: '2026-12-10', items: [item], total: 3 },
      'Shop',
      'https://shop.example',
    );
    expect(email.subject).toBe('Shop: 3 products are low on stock');
    expect(email.text).toContain('Mojo (MOJ): Out of stock');
    expect(email.text).toContain('1 emptiest of 3');
  });
});

describe('classifyFailure', () => {
  const error = (responseCode?: number) => Object.assign(new Error('x'), { responseCode });

  it('retries only when the server certainly did not take the message', () => {
    expect(classifyFailure(error(), false)).toBe('retry');
    expect(classifyFailure(error(451), true)).toBe('retry');
    expect(classifyFailure(error(550), false)).toBe('permanent');
    expect(classifyFailure(error(), true)).toBe('uncertain');
  });
});
