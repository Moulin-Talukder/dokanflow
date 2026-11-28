import type { Customer, Product } from '@dokanflow/shared';
import { describe, expect, it } from 'vitest';
import { idempotencyKeySchema } from '@dokanflow/shared';
import { addToCart, type CartState, emptyCart, evaluateCart, saleIdempotencyKey } from './cart';

function product(overrides: Partial<Product>): Product {
  return {
    id: crypto.randomUUID(),
    name: 'Item',
    sku: 'ITEM',
    barcode: null,
    category: null,
    unit: 'piece',
    pricePoisha: 4500,
    costPoisha: 3000,
    vatRateBp: null,
    lowStockThreshold: null,
    archived: false,
    stockQuantity: 100,
    isLowStock: false,
    unitLocked: false,
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
    ...overrides,
  };
}

const rice = product({ name: 'Rice', unit: 'gram', pricePoisha: 8550, vatRateBp: 750 });
const soap = product({ name: 'Soap', pricePoisha: 4500, vatRateBp: 1500 });

describe('addToCart', () => {
  it('adds new items with quantity 1 and increments pieces scanned again', () => {
    let lines = addToCart([], soap);
    lines = addToCart(lines, soap);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.quantityInput).toBe('2');
  });

  it('leaves the quantity of a weighed item for the cashier to type', () => {
    const lines = addToCart(addToCart([], rice), rice);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.quantityInput).toBe('1');
  });
});

describe('evaluateCart', () => {
  const cart = (overrides: Partial<CartState>): CartState => ({ ...emptyCart, ...overrides });

  it('computes live totals with weighed quantities and discounts', () => {
    const result = evaluateCart(
      cart({
        lines: [
          { product: rice, quantityInput: '1.5 kg', discountInput: '' },
          { product: soap, quantityInput: '3', discountInput: '10%' },
        ],
        saleDiscountInput: '10',
        cashInput: '400',
      }),
    );
    expect(result.totals).toMatchObject({
      subtotalPoisha: 12825 + 13500,
      lineDiscountPoisha: 1350,
      saleDiscountPoisha: 1000,
      totalPoisha: 12825 + 13500 - 1350 - 1000,
    });
    expect(result.changePoisha).toBe(40000 - 23975);
    expect(result.request).toEqual({
      lines: [
        { productId: rice.id, quantity: 1500, discount: null },
        { productId: soap.id, quantity: 3, discount: { type: 'percent', percentBp: 1000 } },
      ],
      saleDiscount: { type: 'amount', amountPoisha: 1000 },
      customerId: null,
      payment: { method: 'cash', tenderedPoisha: 40000 },
      creditOverride: null,
      expectedTotalPoisha: 23975,
    });
  });

  it('accepts grams as well as kg for weighed items', () => {
    const result = evaluateCart(
      cart({ lines: [{ product: rice, quantityInput: '500 g', discountInput: '' }] }),
    );
    expect(result.totals?.totalPoisha).toBe(4275);
  });

  it('flags invalid quantities and discounts per line, and shows no totals', () => {
    const result = evaluateCart(
      cart({
        lines: [
          { product: soap, quantityInput: '1.5', discountInput: '' },
          { product: rice, quantityInput: '1', discountInput: 'abc' },
        ],
      }),
    );
    expect(result.lineIssues).toEqual(['invalid_quantity', 'invalid_discount']);
    expect(result.totals).toBeNull();
    expect(result.request).toBeNull();
  });

  it('refuses a discount above the price, and a sale discount above the total', () => {
    expect(
      evaluateCart(cart({ lines: [{ product: soap, quantityInput: '1', discountInput: '46' }] }))
        .lineIssues,
    ).toEqual(['discount_too_large']);
    expect(
      evaluateCart(
        cart({
          lines: [{ product: soap, quantityInput: '1', discountInput: '' }],
          saleDiscountInput: '45.01',
        }),
      ).saleDiscountIssue,
    ).toBe('too_large');
  });

  it('needs enough cash before the sale can be sent', () => {
    const lines = [{ product: soap, quantityInput: '1', discountInput: '' }];
    const short = evaluateCart(cart({ lines, cashInput: '44.99' }));
    expect(short.cashShort).toBe(true);
    expect(short.request).toBeNull();
    const exact = evaluateCart(cart({ lines, cashInput: '45' }));
    expect(exact.changePoisha).toBe(0);
    expect(exact.request).not.toBeNull();
    expect(evaluateCart(cart({ lines })).request).toBeNull(); // no cash entered yet
  });

  it('an empty cart has no totals and nothing to send', () => {
    const result = evaluateCart(emptyCart);
    expect(result.totals).toBeNull();
    expect(result.request).toBeNull();
  });
});

describe('evaluateCart payments', () => {
  const customer = (overrides: Partial<Customer> = {}): Customer => ({
    id: crypto.randomUUID(),
    name: 'Karim',
    phone: '+8801712345678',
    address: null,
    creditLimitPoisha: null,
    balancePoisha: 0,
    archived: false,
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
    ...overrides,
  });
  // 10 soaps: 450.00.
  const lines = [{ product: soap, quantityInput: '10', discountInput: '' }];
  const cart = (overrides: Partial<CartState>): CartState => ({
    ...emptyCart,
    lines,
    ...overrides,
  });

  it('lets cash cover what card, wallet and due leave, with change', () => {
    const karim = customer();
    const result = evaluateCart(
      cart({
        cardInput: '100',
        cardReference: ' VISA-1 ',
        walletInput: '50.50',
        walletReference: 'BK1',
        dueInput: '200',
        customer: karim,
        cashInput: '100',
      }),
    );
    expect(result.cashDuePoisha).toBe(45_000 - 10_000 - 5_050 - 20_000);
    expect(result.changePoisha).toBe(10_000 - 9_950);
    expect(result.request).toMatchObject({
      customerId: karim.id,
      payments: [
        { method: 'cash', amountPoisha: 9_950, tenderedPoisha: 10_000 },
        { method: 'card', amountPoisha: 10_000, reference: 'VISA-1' },
        { method: 'mobile_wallet', amountPoisha: 5_050, reference: 'BK1' },
        { method: 'due', amountPoisha: 20_000 },
      ],
      creditOverride: null,
    });
    expect(result.request?.payment).toBeUndefined();
  });

  it('needs no cash when the other methods cover the total', () => {
    const result = evaluateCart(cart({ cardInput: '450', cardReference: '' }));
    expect(result.cashDuePoisha).toBe(0);
    expect(result.request?.payments).toEqual([
      { method: 'card', amountPoisha: 45_000, reference: null },
    ]);
  });

  it('refuses parts above the total, bad amounts and a due without a customer', () => {
    expect(evaluateCart(cart({ cardInput: '451' }))).toMatchObject({
      paymentIssue: 'exceeds_total',
      request: null,
    });
    expect(evaluateCart(cart({ walletInput: 'abc' }))).toMatchObject({
      paymentIssue: 'invalid_amount',
      request: null,
    });
    expect(evaluateCart(cart({ dueInput: '450' }))).toMatchObject({
      paymentIssue: 'due_needs_customer',
      request: null,
    });
  });

  it('still needs enough cash for the rest', () => {
    const result = evaluateCart(cart({ cardInput: '400', cashInput: '49.99' }));
    expect(result.cashShort).toBe(true);
    expect(result.request).toBeNull();
  });

  it('blocks a due over the credit limit until an override reason is given', () => {
    const karim = customer({ balancePoisha: 30_000, creditLimitPoisha: 50_000 });
    const over = evaluateCart(cart({ dueInput: '450', customer: karim }));
    expect(over.creditExceeded).toEqual({ balanceAfterPoisha: 75_000, creditLimitPoisha: 50_000 });
    expect(over.request).toBeNull();
    expect(
      evaluateCart(cart({ dueInput: '450', customer: karim, overrideReason: 'ok' })).request,
    ).toBeNull();
    const overridden = evaluateCart(
      cart({ dueInput: '450', customer: karim, overrideReason: '  Pays on Friday ' }),
    );
    expect(overridden.request?.creditOverride).toEqual({ reason: 'Pays on Friday' });
    const within = evaluateCart(cart({ dueInput: '200', cashInput: '250', customer: karim }));
    expect(within.creditExceeded).toBeNull();
    expect(within.request?.creditOverride).toBeNull();
  });

  it('attaches a customer to a plain cash sale without a due', () => {
    const karim = customer();
    const result = evaluateCart(cart({ cashInput: '500', customer: karim }));
    expect(result.request).toMatchObject({
      customerId: karim.id,
      payment: { method: 'cash', tenderedPoisha: 50_000 },
    });
  });
});

describe('saleIdempotencyKey', () => {
  const request = evaluateCart({
    ...emptyCart,
    lines: [{ product: soap, quantityInput: '1', discountInput: '' }],
    cashInput: '45',
  }).request;
  if (!request) throw new Error('expected a request');

  it('is stable for the same cart, so a double-click sends the same key', () => {
    expect(saleIdempotencyKey('abc123', 0, request)).toBe(saleIdempotencyKey('abc123', 0, request));
  });

  it('changes with the cart and after each completed sale', () => {
    const other = { ...request, payment: { method: 'cash' as const, tenderedPoisha: 5000 } };
    expect(saleIdempotencyKey('abc123', 0, other)).not.toBe(
      saleIdempotencyKey('abc123', 0, request),
    );
    expect(saleIdempotencyKey('abc123', 1, request)).not.toBe(
      saleIdempotencyKey('abc123', 0, request),
    );
  });

  it('is a valid Idempotency-Key header value', () => {
    const key = saleIdempotencyKey(crypto.randomUUID().replace(/-/g, ''), 12, request);
    expect(idempotencyKeySchema.safeParse(key).success).toBe(true);
  });
});
