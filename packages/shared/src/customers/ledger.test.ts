import { describe, expect, it } from 'vitest';
import {
  maxCollectablePoisha,
  parseProviderAmount,
  poishaToProviderAmount,
  replayLedger,
} from './ledger.js';
import {
  collectDueRequestSchema,
  createCustomerRequestSchema,
  statementQuerySchema,
} from './schemas.js';

describe('replayLedger', () => {
  it('runs a balance: dues add, payments subtract, the last balance is the sum', () => {
    const entries = [
      { type: 'sale_due' as const, amountPoisha: 5000 },
      { type: 'payment' as const, amountPoisha: -2000 },
      { type: 'sale_due' as const, amountPoisha: 1500 },
      { type: 'payment' as const, amountPoisha: -4500 },
    ];
    const balances = replayLedger(entries);
    expect(balances).toEqual([5000, 3000, 4500, 0]);
    expect(balances.at(-1)).toBe(entries.reduce((s, e) => s + e.amountPoisha, 0));
  });

  it('refuses an overpayment', () => {
    expect(() =>
      replayLedger([
        { type: 'sale_due', amountPoisha: 1000 },
        { type: 'payment', amountPoisha: -1001 },
      ]),
    ).toThrow(/overpay/);
  });

  it('lets a void of an already paid due become store credit', () => {
    expect(
      replayLedger([
        { type: 'sale_due', amountPoisha: 1000 },
        { type: 'payment', amountPoisha: -1000 },
        { type: 'sale_void', amountPoisha: -1000 },
      ]),
    ).toEqual([1000, 0, -1000]);
  });

  it('lets a confirmed online payment become store credit, but not a counter payment', () => {
    expect(replayLedger([{ type: 'payment', amountPoisha: -500, allowsCredit: true }])).toEqual([
      -500,
    ]);
    expect(() => replayLedger([{ type: 'payment', amountPoisha: -500 }])).toThrow();
  });

  it('rejects entries with the wrong sign', () => {
    expect(() => replayLedger([{ type: 'sale_due', amountPoisha: -1 }])).toThrow(/wrong sign/);
    expect(() => replayLedger([{ type: 'payment', amountPoisha: 1 }])).toThrow(/wrong sign/);
    expect(() => replayLedger([{ type: 'sale_void', amountPoisha: 0 }])).toThrow(/wrong sign/);
  });

  it('never collects more than is owed', () => {
    expect(maxCollectablePoisha(4500)).toBe(4500);
    expect(maxCollectablePoisha(-300)).toBe(0);
  });
});

describe('provider amounts', () => {
  it.each([
    ['1250.00', 125000],
    ['1250', 125000],
    ['99.5', 9950],
    ['10.01', 1001],
    [1250, 125000],
  ])('parses %j exactly as %i poisha', (input, poisha) => {
    expect(parseProviderAmount(input)).toBe(poisha);
  });

  it.each(['1250.001', '-5', 'abc', '', null, undefined, '1e3'])('rejects %j', (input) => {
    expect(parseProviderAmount(input)).toBeNull();
  });

  it('formats poisha for providers and round-trips', () => {
    expect(poishaToProviderAmount(125000)).toBe('1250.00');
    expect(poishaToProviderAmount(1001)).toBe('10.01');
    expect(parseProviderAmount(poishaToProviderAmount(987654))).toBe(987654);
  });
});

describe('customer schemas', () => {
  it('normalizes the phone number and defaults optional fields', () => {
    expect(createCustomerRequestSchema.parse({ name: ' Karim ', phone: '017 1234 5678' })).toEqual({
      name: 'Karim',
      phone: '+8801712345678',
      address: null,
      creditLimitPoisha: null,
    });
  });

  it('collections are positive and refuse online (that goes through payment links)', () => {
    expect(collectDueRequestSchema.safeParse({ method: 'cash', amountPoisha: 0 }).success).toBe(
      false,
    );
    expect(collectDueRequestSchema.safeParse({ method: 'online', amountPoisha: 100 }).success).toBe(
      false,
    );
    expect(
      collectDueRequestSchema.parse({
        method: 'mobile_wallet',
        amountPoisha: 100,
        reference: 'BK9',
      }),
    ).toEqual({
      method: 'mobile_wallet',
      amountPoisha: 100,
      reference: 'BK9',
    });
  });

  it('statements need a valid range', () => {
    expect(statementQuerySchema.safeParse({ from: '2026-11-01', to: '2026-11-30' }).success).toBe(
      true,
    );
    expect(statementQuerySchema.safeParse({ from: '2026-11-30', to: '2026-11-01' }).success).toBe(
      false,
    );
  });
});
