/**
 * Customer balances. The database trigger on customer_ledger_entries is the
 * authority; these mirror its rules for pre-checks, display and tests.
 */
export type LedgerEntryType = 'sale_due' | 'payment' | 'sale_void';

export interface LedgerEntryInput {
  type: LedgerEntryType;
  /** Signed: sale_due adds (> 0); payments and void reversals subtract (< 0). */
  amountPoisha: number;
  /**
   * Payments may only take the balance below zero when the money has already
   * moved and must be recorded (a confirmed online payment).
   */
  allowsCredit?: boolean;
}

/** Whether an entry may take the balance below zero (store credit). */
export function mayGoNegative(entry: LedgerEntryInput): boolean {
  return entry.type === 'sale_void' || entry.allowsCredit === true;
}

/** Replays entries from zero; each result is that entry's balance_after. Throws on a broken rule. */
export function replayLedger(entries: readonly LedgerEntryInput[]): number[] {
  let balance = 0;
  return entries.map((entry, i) => {
    const signOk = entry.type === 'sale_due' ? entry.amountPoisha > 0 : entry.amountPoisha < 0;
    if (!Number.isSafeInteger(entry.amountPoisha) || !signOk) {
      throw new RangeError(`entry ${String(i)} has the wrong sign for ${entry.type}`);
    }
    balance += entry.amountPoisha;
    if (balance < 0 && !mayGoNegative(entry)) {
      throw new RangeError(`entry ${String(i)} would overpay the balance`);
    }
    return balance;
  });
}

/** How much of a collection is allowed: no more than what is owed. */
export function maxCollectablePoisha(balancePoisha: number): number {
  return Math.max(0, balancePoisha);
}

/**
 * Parses a payment provider's decimal amount ("1250.00", "10", "99.5") into poisha,
 * exactly. Returns null for anything with more than 2 decimals or not a number.
 */
export function parseProviderAmount(value: unknown): number | null {
  const text =
    typeof value === 'number' ? value.toFixed(2) : typeof value === 'string' ? value.trim() : '';
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** Poisha as the decimal string providers expect: 125000 → "1250.00". */
export function poishaToProviderAmount(poisha: number): string {
  return `${String(Math.floor(poisha / 100))}.${String(poisha % 100).padStart(2, '0')}`;
}
