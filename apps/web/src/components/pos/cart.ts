import {
  calculateSale,
  cashChangePoisha,
  checkCreditLimit,
  type CreateSaleInput,
  type Customer,
  type Discount,
  parseDiscountInput,
  parseQuantityWithUnit,
  parseTakaToPoisha,
  type Product,
  type SaleTotals,
} from '@dokanflow/shared';

/** A cart line keeps the text the cashier typed; it is parsed on every render. */
export interface CartLine {
  product: Product;
  quantityInput: string;
  discountInput: string;
}

export interface CartState {
  lines: CartLine[];
  saleDiscountInput: string;
  /** Cash handed over, for the part not paid by card, wallet or due. */
  cashInput: string;
  cardInput: string;
  cardReference: string;
  walletInput: string;
  walletReference: string;
  /** The part left on the customer's account. */
  dueInput: string;
  customer: Customer | null;
  /** An owner's or manager's reason for going over the customer's credit limit. */
  overrideReason: string;
}

export type PaymentIssue = 'invalid_amount' | 'exceeds_total' | 'due_needs_customer';

export interface CreditStatus {
  balanceAfterPoisha: number;
  creditLimitPoisha: number;
}

export type LineIssue = 'invalid_quantity' | 'invalid_discount' | 'discount_too_large';
export type SaleDiscountIssue = 'invalid' | 'too_large';

export interface CartEvaluation {
  lineIssues: (LineIssue | null)[];
  saleDiscountIssue: SaleDiscountIssue | null;
  /** Null while any input is invalid. */
  totals: SaleTotals | null;
  /** Cash received in poisha, null if blank or invalid. */
  cashPoisha: number | null;
  /** Change to give, null if cash is missing or short. */
  changePoisha: number | null;
  cashShort: boolean;
  /** What cash must cover: the total less card, wallet and due. */
  cashDuePoisha: number | null;
  duePoisha: number;
  paymentIssue: PaymentIssue | null;
  /** Set when the due would take the customer over their credit limit. */
  creditExceeded: CreditStatus | null;
  /** Over the limit and a reason (at least 3 characters) was given. */
  overrideGiven: boolean;
  /** The request body, ready to send, when everything is valid and paid. */
  request: CreateSaleInput | null;
}

export const emptyCart: CartState = {
  lines: [],
  saleDiscountInput: '',
  cashInput: '',
  cardInput: '',
  cardReference: '',
  walletInput: '',
  walletReference: '',
  dueInput: '',
  customer: null,
  overrideReason: '',
};

/** A blank amount is zero; anything else must be a valid taka amount. */
function parseAmount(input: string): number | null {
  return input.trim() === '' ? 0 : parseTakaToPoisha(input);
}

const reference = (input: string): string | null => (input.trim() === '' ? null : input.trim());

/**
 * Adds a product. Scanning an item already in the cart adds one more piece; for
 * weighed items the quantity is left for the cashier to type.
 */
export function addToCart(lines: CartLine[], product: Product): CartLine[] {
  const existing = lines.findIndex((l) => l.product.id === product.id);
  if (existing === -1) {
    return [...lines, { product, quantityInput: '1', discountInput: '' }];
  }
  if (product.unit !== 'piece') return lines;
  return lines.map((line, i) => {
    if (i !== existing) return line;
    const current = parseQuantityWithUnit(line.quantityInput, 'piece');
    return { ...line, quantityInput: String((current ?? 0) + 1) };
  });
}

/**
 * Parses every input and computes the totals with the same shared calculator the
 * API uses, so the screen shows exactly what the server will record.
 */
export function evaluateCart(state: CartState): CartEvaluation {
  const lineIssues: (LineIssue | null)[] = [];
  const parsed: { quantity: number; discount: Discount | null }[] = [];
  for (const line of state.lines) {
    const quantity = parseQuantityWithUnit(line.quantityInput, line.product.unit);
    const discount = parseDiscountInput(line.discountInput);
    if (quantity === null || quantity <= 0) lineIssues.push('invalid_quantity');
    else if (!discount.ok) lineIssues.push('invalid_discount');
    else lineIssues.push(null);
    parsed.push({ quantity: quantity ?? 0, discount: discount.ok ? discount.discount : null });
  }
  const saleDiscountParsed = parseDiscountInput(state.saleDiscountInput);
  let saleDiscountIssue: SaleDiscountIssue | null = saleDiscountParsed.ok ? null : 'invalid';
  const saleDiscount = saleDiscountParsed.ok ? saleDiscountParsed.discount : null;

  let totals: SaleTotals | null = null;
  // `some` rather than `every`: an inferred type predicate would narrow lineIssues to null[].
  if (state.lines.length > 0 && !lineIssues.some((i) => i !== null) && saleDiscountIssue === null) {
    const result = calculateSale(
      state.lines.map((line, i) => ({
        unit: line.product.unit,
        quantity: parsed[i]?.quantity ?? 0,
        unitPricePoisha: line.product.pricePoisha,
        vatRateBp: line.product.vatRateBp,
        discount: parsed[i]?.discount ?? null,
      })),
      saleDiscount,
    );
    if (result.ok) {
      totals = result.totals;
    } else if (result.error.kind === 'line_discount_exceeds_price') {
      lineIssues[result.error.line] = 'discount_too_large';
    } else {
      saleDiscountIssue = 'too_large';
    }
  }

  // Card, wallet and due are typed; cash covers whatever is left.
  const card = parseAmount(state.cardInput);
  const wallet = parseAmount(state.walletInput);
  const due = parseAmount(state.dueInput);
  let paymentIssue: PaymentIssue | null = null;
  let cashDuePoisha: number | null = null;
  if (card === null || wallet === null || due === null) {
    paymentIssue = 'invalid_amount';
  } else if (totals) {
    cashDuePoisha = totals.totalPoisha - card - wallet - due;
    if (cashDuePoisha < 0) {
      paymentIssue = 'exceeds_total';
      cashDuePoisha = null;
    } else if (due > 0 && state.customer === null) {
      paymentIssue = 'due_needs_customer';
    }
  }
  const duePoisha = due ?? 0;

  const cashPoisha = state.cashInput.trim() === '' ? null : parseTakaToPoisha(state.cashInput);
  const cashNeeded = cashDuePoisha !== null && cashDuePoisha > 0;
  const changePoisha =
    cashNeeded && cashPoisha !== null ? cashChangePoisha(cashDuePoisha ?? 0, cashPoisha) : null;
  const cashShort = cashNeeded && cashPoisha !== null && changePoisha === null;
  const cashReady = cashDuePoisha === 0 || changePoisha !== null;

  const credit =
    state.customer && duePoisha > 0
      ? checkCreditLimit({
          balancePoisha: state.customer.balancePoisha,
          duePoisha,
          creditLimitPoisha: state.customer.creditLimitPoisha,
        })
      : null;
  const creditExceeded =
    credit && !credit.ok
      ? {
          balanceAfterPoisha: credit.balanceAfterPoisha,
          creditLimitPoisha: credit.creditLimitPoisha,
        }
      : null;
  const overrideReason = state.overrideReason.trim();
  const overrideGiven = creditExceeded !== null && overrideReason.length >= 3;

  let request: CreateSaleInput | null = null;
  if (
    totals &&
    cashDuePoisha !== null &&
    paymentIssue === null &&
    cashReady &&
    (creditExceeded === null || overrideGiven)
  ) {
    const onlyCash = card === 0 && wallet === 0 && duePoisha === 0;
    const parts: NonNullable<CreateSaleInput['payments']> = [];
    if (cashNeeded && cashPoisha !== null) {
      parts.push({ method: 'cash', amountPoisha: cashDuePoisha, tenderedPoisha: cashPoisha });
    }
    if (card) {
      parts.push({ method: 'card', amountPoisha: card, reference: reference(state.cardReference) });
    }
    if (wallet) {
      parts.push({
        method: 'mobile_wallet',
        amountPoisha: wallet,
        reference: reference(state.walletReference),
      });
    }
    if (duePoisha > 0) parts.push({ method: 'due', amountPoisha: duePoisha });
    request = {
      lines: state.lines.map((line, i) => ({
        productId: line.product.id,
        quantity: parsed[i]?.quantity ?? 0,
        discount: parsed[i]?.discount ?? null,
      })),
      saleDiscount,
      customerId: state.customer?.id ?? null,
      // A plain cash sale (including a free one) keeps the single-payment form.
      ...(onlyCash
        ? { payment: { method: 'cash' as const, tenderedPoisha: cashPoisha ?? 0 } }
        : { payments: parts }),
      creditOverride: overrideGiven ? { reason: overrideReason } : null,
      expectedTotalPoisha: totals.totalPoisha,
    };
  }

  return {
    lineIssues,
    saleDiscountIssue,
    totals,
    cashPoisha,
    changePoisha,
    cashShort,
    cashDuePoisha,
    duePoisha,
    paymentIssue,
    creditExceeded,
    overrideGiven,
    request,
  };
}

/** 64-bit FNV-1a over a string, as 16 hex characters. */
function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

/**
 * The Idempotency-Key for a sale attempt: the same cart in the same POS session
 * always gives the same key (so retries and double-clicks are de-duplicated by the
 * server), while each completed sale bumps `saleCounter` so the next one is new.
 */
export function saleIdempotencyKey(
  sessionNonce: string,
  saleCounter: number,
  request: CreateSaleInput,
): string {
  return `pos-${sessionNonce}-${String(saleCounter)}-${fnv1a64(JSON.stringify(request))}`;
}
