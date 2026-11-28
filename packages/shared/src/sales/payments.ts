import type { SalePaymentPart, SalePaymentRequest } from './schemas.js';

/** A payment row as stored on the sale. */
export interface ResolvedSalePayment {
  method: 'cash' | 'card' | 'mobile_wallet' | 'due';
  /** Applied to the sale. */
  amountPoisha: number;
  tenderedPoisha: number | null;
  changePoisha: number | null;
  reference: string | null;
}

export type SalePaymentsResult =
  | { ok: true; payments: ResolvedSalePayment[]; paidPoisha: number; duePoisha: number }
  | { ok: false; error: 'amounts_do_not_match_total' | 'cash_short' };

/**
 * Turns the request's payment (one method for the whole total) or payments (a
 * split) into stored rows. Split amounts must add up to the total exactly. Cash
 * may be tendered above its amount, and the difference is the change. Due amounts
 * count towards `duePoisha`, everything else towards `paidPoisha`.
 */
export function resolveSalePayments(
  totalPoisha: number,
  input: { payment?: SalePaymentRequest | undefined; payments?: SalePaymentPart[] | undefined },
): SalePaymentsResult {
  let parts: SalePaymentPart[];
  if (input.payment) {
    const p = input.payment;
    if (p.method === 'cash') {
      parts = [{ method: 'cash', amountPoisha: totalPoisha, tenderedPoisha: p.tenderedPoisha }];
    } else if (p.method === 'due') {
      parts = [{ method: 'due', amountPoisha: totalPoisha }];
    } else {
      parts = [{ method: p.method, amountPoisha: totalPoisha, reference: p.reference }];
    }
  } else {
    parts = input.payments ?? [];
    if (parts.reduce((sum, p) => sum + p.amountPoisha, 0) !== totalPoisha) {
      return { ok: false, error: 'amounts_do_not_match_total' };
    }
  }

  const payments: ResolvedSalePayment[] = [];
  for (const part of parts) {
    if (part.method === 'cash') {
      if (part.tenderedPoisha < part.amountPoisha) return { ok: false, error: 'cash_short' };
      payments.push({
        method: 'cash',
        amountPoisha: part.amountPoisha,
        tenderedPoisha: part.tenderedPoisha,
        changePoisha: part.tenderedPoisha - part.amountPoisha,
        reference: null,
      });
    } else {
      payments.push({
        method: part.method,
        amountPoisha: part.amountPoisha,
        tenderedPoisha: null,
        changePoisha: null,
        reference: 'reference' in part ? part.reference : null,
      });
    }
  }
  const duePoisha = payments
    .filter((p) => p.method === 'due')
    .reduce((s, p) => s + p.amountPoisha, 0);
  return { ok: true, payments, paidPoisha: totalPoisha - duePoisha, duePoisha };
}

export type CreditCheck =
  { ok: true } | { ok: false; creditLimitPoisha: number; balanceAfterPoisha: number };

/**
 * A due may not take the customer's balance above their credit limit. No limit
 * means no cap. Store credit (a negative balance) counts in the customer's favour.
 */
export function checkCreditLimit(input: {
  balancePoisha: number;
  duePoisha: number;
  creditLimitPoisha: number | null;
}): CreditCheck {
  const balanceAfterPoisha = input.balancePoisha + input.duePoisha;
  if (input.creditLimitPoisha === null || input.duePoisha === 0) return { ok: true };
  return balanceAfterPoisha <= input.creditLimitPoisha
    ? { ok: true }
    : { ok: false, creditLimitPoisha: input.creditLimitPoisha, balanceAfterPoisha };
}
