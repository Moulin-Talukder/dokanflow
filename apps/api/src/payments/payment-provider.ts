/**
 * An online payment gateway. Providers only open sessions and confirm payments;
 * what a confirmed payment does (the due payment and ledger entry) is decided by
 * PaymentsService, which never trusts a redirect or callback without validate().
 */
export type PaymentProviderName = 'mock' | 'sslcommerz' | 'disabled';

export interface CreateSessionInput {
  /** Our transaction id; the provider echoes it back. */
  tranId: string;
  amountPoisha: number;
  currency: 'BDT';
  shopName: string;
  customer: { name: string; phone: string };
  urls: { success: string; fail: string; cancel: string; ipn: string };
}

export interface CreateSessionResult {
  /** Where to send the payer. */
  gatewayUrl: string;
  /** The provider's session id, if it has one. */
  sessionKey: string | null;
}

/**
 * The provider's own server-side answer about a payment. `valid` is true only for
 * a successful payment the provider confirms (first time or again). The caller must
 * still check that the transaction id, amount and currency are the ones we created.
 */
export type ValidationResult =
  | {
      valid: true;
      tranId: string;
      /** Null if the provider's amount is not an exact decimal with at most 2 places. */
      amountPoisha: number | null;
      currency: string;
      valId: string;
      /** The bank or wallet's transaction id, kept as the payment reference. */
      bankTranId: string | null;
    }
  | { valid: false; reason: string };

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  createSession(input: CreateSessionInput): Promise<CreateSessionResult>;
  /** Asks the provider (never the payer's browser) whether `valId` is a real payment. */
  validate(valId: string): Promise<ValidationResult>;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export class PaymentProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentProviderError';
  }
}
