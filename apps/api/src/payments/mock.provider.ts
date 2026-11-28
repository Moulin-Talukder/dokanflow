import { randomBytes } from 'node:crypto';
import { parseProviderAmount, poishaToProviderAmount } from '@dokanflow/shared';
import { z } from 'zod';
import type {
  CreateSessionInput,
  CreateSessionResult,
  PaymentProvider,
  ValidationResult,
} from './payment-provider.js';

/** Where the mock gateway keeps its state (Redis in the app, a Map in unit tests). */
export interface MockGatewayStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

/** What the mock "gateway" remembers about a session. */
export interface MockSession {
  tranId: string;
  amount: string;
  currency: string;
  urls: CreateSessionInput['urls'];
}

interface MockValidation {
  tranId: string;
  amount: string;
  currency: string;
  /** How many times the payment has been validated; the first answer is VALID. */
  validations: number;
}

/** The fields a real gateway would send to the IPN and success URLs. */
export type MockCallbackFields = Record<string, string>;

export type MockOutcome = 'success' | 'fail' | 'cancel';

const TTL_SECONDS = 24 * 60 * 60;
const sessionKey = (tranId: string) => `mockpay:session:${tranId}`;
const validationKey = (valId: string) => `mockpay:val:${valId}`;

const sessionSchema = z.object({
  tranId: z.string(),
  amount: z.string(),
  currency: z.string(),
  urls: z.object({ success: z.string(), fail: z.string(), cancel: z.string(), ipn: z.string() }),
});

const validationSchema = z.object({
  tranId: z.string(),
  amount: z.string(),
  currency: z.string(),
  validations: z.number().int(),
});

function parseStored<S extends z.ZodType>(schema: S, raw: string | null): z.infer<S> | null {
  if (raw === null) return null;
  const parsed = schema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

/**
 * A local stand-in for a payment gateway, shaped like SSLCommerz: a hosted payment
 * page, a val_id per successful payment, and a validation API that answers VALID
 * the first time and VALIDATED after that. Development and tests only (the API
 * refuses PAYMENT_PROVIDER=mock in production).
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock' as const;

  constructor(
    private readonly store: MockGatewayStore,
    /** The web app's origin; the mock payment page lives there. */
    private readonly webOrigin: string,
  ) {}

  async createSession(input: CreateSessionInput): Promise<CreateSessionResult> {
    const session: MockSession = {
      tranId: input.tranId,
      amount: poishaToProviderAmount(input.amountPoisha),
      currency: input.currency,
      urls: input.urls,
    };
    await this.store.set(sessionKey(input.tranId), JSON.stringify(session), TTL_SECONDS);
    return {
      gatewayUrl: `${this.webOrigin}/pay/mock/${encodeURIComponent(input.tranId)}`,
      sessionKey: `MOCK-${randomBytes(8).toString('hex')}`,
    };
  }

  async session(tranId: string): Promise<MockSession | null> {
    return parseStored(sessionSchema, await this.store.get(sessionKey(tranId)));
  }

  /**
   * The payer pressed a button on the mock page. Returns the fields the gateway
   * would post to our IPN and browser return URLs. Only a success creates a val_id.
   */
  async complete(
    tranId: string,
    outcome: MockOutcome,
  ): Promise<{ session: MockSession; fields: MockCallbackFields } | null> {
    const session = await this.session(tranId);
    if (!session) return null;
    const base = { tran_id: tranId, amount: session.amount, currency: session.currency };
    if (outcome !== 'success') {
      return {
        session,
        fields: { ...base, status: outcome === 'fail' ? 'FAILED' : 'CANCELLED' },
      };
    }
    const valId = `MOCKVAL${randomBytes(12).toString('hex')}`;
    const validation: MockValidation = { ...base, tranId, validations: 0 };
    await this.store.set(validationKey(valId), JSON.stringify(validation), TTL_SECONDS);
    return {
      session,
      fields: {
        ...base,
        status: 'VALID',
        val_id: valId,
        bank_tran_id: `MOCKBANK${randomBytes(6).toString('hex')}`,
      },
    };
  }

  async validate(valId: string): Promise<ValidationResult> {
    const key = validationKey(valId);
    const record = parseStored(validationSchema, await this.store.get(key));
    if (!record) return { valid: false, reason: 'INVALID_TRANSACTION' };
    await this.store.set(
      key,
      JSON.stringify({ ...record, validations: record.validations + 1 }),
      TTL_SECONDS,
    );
    return {
      valid: true,
      tranId: record.tranId,
      amountPoisha: parseProviderAmount(record.amount),
      currency: record.currency,
      valId,
      bankTranId: null,
    };
  }
}
