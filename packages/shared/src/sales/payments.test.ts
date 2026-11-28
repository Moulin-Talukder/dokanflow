import { describe, expect, it } from 'vitest';
import { checkCreditLimit, resolveSalePayments } from './payments.js';
import { createSaleRequestSchema } from './schemas.js';

describe('resolveSalePayments', () => {
  it('a single cash payment covers the total and gives change', () => {
    expect(
      resolveSalePayments(20425, { payment: { method: 'cash', tenderedPoisha: 25000 } }),
    ).toEqual({
      ok: true,
      paidPoisha: 20425,
      duePoisha: 0,
      payments: [
        {
          method: 'cash',
          amountPoisha: 20425,
          tenderedPoisha: 25000,
          changePoisha: 4575,
          reference: null,
        },
      ],
    });
  });

  it('single card, wallet and due payments take the whole total', () => {
    expect(
      resolveSalePayments(5000, { payment: { method: 'mobile_wallet', reference: 'BK123' } }),
    ).toMatchObject({
      ok: true,
      paidPoisha: 5000,
      duePoisha: 0,
      payments: [{ method: 'mobile_wallet', amountPoisha: 5000, reference: 'BK123' }],
    });
    expect(resolveSalePayments(5000, { payment: { method: 'due' } })).toMatchObject({
      ok: true,
      paidPoisha: 0,
      duePoisha: 5000,
    });
  });

  it('splits cash, card, wallet and due, with change only on the cash part', () => {
    const result = resolveSalePayments(10000, {
      payments: [
        { method: 'cash', amountPoisha: 3000, tenderedPoisha: 5000 },
        { method: 'card', amountPoisha: 2000, reference: '4242' },
        { method: 'mobile_wallet', amountPoisha: 1000, reference: null },
        { method: 'due', amountPoisha: 4000 },
      ],
    });
    expect(result).toEqual({
      ok: true,
      paidPoisha: 6000,
      duePoisha: 4000,
      payments: [
        {
          method: 'cash',
          amountPoisha: 3000,
          tenderedPoisha: 5000,
          changePoisha: 2000,
          reference: null,
        },
        {
          method: 'card',
          amountPoisha: 2000,
          tenderedPoisha: null,
          changePoisha: null,
          reference: '4242',
        },
        {
          method: 'mobile_wallet',
          amountPoisha: 1000,
          tenderedPoisha: null,
          changePoisha: null,
          reference: null,
        },
        {
          method: 'due',
          amountPoisha: 4000,
          tenderedPoisha: null,
          changePoisha: null,
          reference: null,
        },
      ],
    });
  });

  it('refuses a split that does not add up to the total, by even one poisha', () => {
    for (const due of [3999, 4001]) {
      expect(
        resolveSalePayments(10000, {
          payments: [
            { method: 'cash', amountPoisha: 6000, tenderedPoisha: 6000 },
            { method: 'due', amountPoisha: due },
          ],
        }),
      ).toEqual({ ok: false, error: 'amounts_do_not_match_total' });
    }
  });

  it('refuses cash tendered below its amount', () => {
    expect(
      resolveSalePayments(10000, { payment: { method: 'cash', tenderedPoisha: 9999 } }),
    ).toEqual({
      ok: false,
      error: 'cash_short',
    });
    expect(
      resolveSalePayments(10000, {
        payments: [
          { method: 'cash', amountPoisha: 6000, tenderedPoisha: 5999 },
          { method: 'due', amountPoisha: 4000 },
        ],
      }),
    ).toEqual({ ok: false, error: 'cash_short' });
  });

  it('accepts a zero total paid in cash (fully discounted sale)', () => {
    expect(
      resolveSalePayments(0, { payment: { method: 'cash', tenderedPoisha: 0 } }),
    ).toMatchObject({
      ok: true,
      paidPoisha: 0,
    });
  });
});

describe('checkCreditLimit', () => {
  it('allows a due up to and including the limit', () => {
    expect(
      checkCreditLimit({ balancePoisha: 3000, duePoisha: 2000, creditLimitPoisha: 5000 }),
    ).toEqual({ ok: true });
  });

  it('refuses one poisha over, reporting the limit and resulting balance', () => {
    expect(
      checkCreditLimit({ balancePoisha: 3000, duePoisha: 2001, creditLimitPoisha: 5000 }),
    ).toEqual({
      ok: false,
      creditLimitPoisha: 5000,
      balanceAfterPoisha: 5001,
    });
  });

  it('treats no limit as unlimited and a zero limit as no credit', () => {
    expect(
      checkCreditLimit({ balancePoisha: 9_000_000, duePoisha: 1, creditLimitPoisha: null }),
    ).toEqual({ ok: true });
    expect(checkCreditLimit({ balancePoisha: 0, duePoisha: 1, creditLimitPoisha: 0 }).ok).toBe(
      false,
    );
  });

  it('counts store credit in the customer’s favour and ignores sales with no due', () => {
    expect(
      checkCreditLimit({ balancePoisha: -2000, duePoisha: 6000, creditLimitPoisha: 4000 }),
    ).toEqual({ ok: true });
    expect(checkCreditLimit({ balancePoisha: 9000, duePoisha: 0, creditLimitPoisha: 0 })).toEqual({
      ok: true,
    });
  });
});

describe('createSaleRequestSchema payments', () => {
  const base = {
    lines: [{ productId: '0b6f1c8e-9a1d-4a53-8f0e-5e2b4d3c2a10', quantity: 1 }],
    expectedTotalPoisha: 1000,
  };

  it('still accepts the Phase 4 single cash payment unchanged', () => {
    const parsed = createSaleRequestSchema.parse({
      ...base,
      payment: { method: 'cash', tenderedPoisha: 1000 },
    });
    expect(parsed).toMatchObject({ customerId: null, creditOverride: null });
  });

  it('requires exactly one of payment or payments, and each method at most once', () => {
    expect(createSaleRequestSchema.safeParse(base).success).toBe(false);
    expect(
      createSaleRequestSchema.safeParse({
        ...base,
        payment: { method: 'due' },
        payments: [{ method: 'due', amountPoisha: 1000 }],
      }).success,
    ).toBe(false);
    expect(
      createSaleRequestSchema.safeParse({
        ...base,
        payments: [
          { method: 'due', amountPoisha: 500 },
          { method: 'due', amountPoisha: 500 },
        ],
      }).success,
    ).toBe(false);
  });

  it('normalizes blank references to null and rejects odd characters', () => {
    const parsed = createSaleRequestSchema.parse({
      ...base,
      payment: { method: 'card', reference: '  ' },
    });
    expect(parsed.payment).toEqual({ method: 'card', reference: null });
    expect(
      createSaleRequestSchema.safeParse({
        ...base,
        payment: { method: 'card', reference: '<script>' },
      }).success,
    ).toBe(false);
  });
});
