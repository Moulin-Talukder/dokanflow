import { parseProviderAmount, poishaToProviderAmount } from '@dokanflow/shared';
import {
  type CreateSessionInput,
  type CreateSessionResult,
  type PaymentProvider,
  PaymentProviderError,
  type ValidationResult,
} from './payment-provider.js';

/**
 * SSLCommerz SANDBOX only. The hosts are fixed here, not configurable, so a
 * misconfiguration can never send requests (or real cards) to the live gateway
 * (securepay.sslcommerz.com).
 *
 * Docs: https://developer.sslcommerz.com/doc/v4/
 */
export const SSLCOMMERZ_SANDBOX = {
  sessionUrl: 'https://sandbox.sslcommerz.com/gwprocess/v4/api.php',
  validationUrl: 'https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php',
} as const;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SslcommerzCredentials {
  storeId: string;
  storePassword: string;
}

const TIMEOUT_MS = 15_000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Customer fields SSLCommerz requires; we keep only name and phone, so the rest are fixed. */
function placeholderCustomerFields(input: CreateSessionInput): Record<string, string> {
  return {
    cus_name: input.customer.name.slice(0, 50),
    cus_email: 'customer@example.com',
    cus_add1: 'N/A',
    cus_city: 'Dhaka',
    cus_postcode: '1000',
    cus_country: 'Bangladesh',
    cus_phone: input.customer.phone,
  };
}

export class SslcommerzSandboxProvider implements PaymentProvider {
  readonly name = 'sslcommerz' as const;

  constructor(
    private readonly credentials: SslcommerzCredentials,
    private readonly fetchFn: FetchLike = fetch,
  ) {}

  async createSession(input: CreateSessionInput): Promise<CreateSessionResult> {
    const form = new URLSearchParams({
      store_id: this.credentials.storeId,
      store_passwd: this.credentials.storePassword,
      total_amount: poishaToProviderAmount(input.amountPoisha),
      currency: input.currency,
      tran_id: input.tranId,
      success_url: input.urls.success,
      fail_url: input.urls.fail,
      cancel_url: input.urls.cancel,
      ipn_url: input.urls.ipn,
      shipping_method: 'NO',
      num_of_item: '1',
      product_name: 'Due payment',
      product_category: 'Due',
      product_profile: 'non-physical-goods',
      value_a: input.shopName.slice(0, 255),
      ...placeholderCustomerFields(input),
    });
    const body = await this.request(SSLCOMMERZ_SANDBOX.sessionUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const gatewayUrl = str(body, 'GatewayPageURL');
    if (str(body, 'status') !== 'SUCCESS' || gatewayUrl === null) {
      // failedreason is the provider's message; it never contains our credentials.
      throw new PaymentProviderError(
        `SSLCommerz refused the session: ${str(body, 'failedreason') ?? 'no reason given'}`,
      );
    }
    if (!gatewayUrl.startsWith('https://sandbox.sslcommerz.com/')) {
      throw new PaymentProviderError('SSLCommerz returned a gateway outside the sandbox');
    }
    return { gatewayUrl, sessionKey: str(body, 'sessionkey') };
  }

  /**
   * Order Validation API. Status VALID (first validation) or VALIDATED (already
   * validated before) means a successful payment; anything else is not one.
   */
  async validate(valId: string): Promise<ValidationResult> {
    const url = new URL(SSLCOMMERZ_SANDBOX.validationUrl);
    url.search = new URLSearchParams({
      val_id: valId,
      store_id: this.credentials.storeId,
      store_passwd: this.credentials.storePassword,
      v: '1',
      format: 'json',
    }).toString();
    const body = await this.request(url.toString(), { method: 'GET' });
    const status = str(body, 'status');
    if (status !== 'VALID' && status !== 'VALIDATED') {
      return { valid: false, reason: status ?? 'NO_STATUS' };
    }
    const tranId = str(body, 'tran_id');
    const currency = str(body, 'currency');
    if (tranId === null || currency === null) {
      return { valid: false, reason: 'INCOMPLETE_RESPONSE' };
    }
    // With currency conversion, currency_type/currency_amount describe what was
    // charged; they must agree with the BDT amount too.
    const currencyType = str(body, 'currency_type');
    const currencyAmount = str(body, 'currency_amount');
    const amountPoisha = parseProviderAmount(str(body, 'amount'));
    if (
      (currencyType !== null && currencyType !== currency) ||
      (currencyAmount !== null && parseProviderAmount(currencyAmount) !== amountPoisha)
    ) {
      return { valid: false, reason: 'CURRENCY_CONVERTED' };
    }
    return {
      valid: true,
      tranId,
      amountPoisha,
      currency,
      valId: str(body, 'val_id') ?? valId,
      bankTranId: str(body, 'bank_tran_id'),
    };
  }

  private async request(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new PaymentProviderError(
        `SSLCommerz is unreachable: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
    if (!response.ok) {
      throw new PaymentProviderError(`SSLCommerz answered HTTP ${String(response.status)}`);
    }
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new PaymentProviderError('SSLCommerz answered with invalid JSON');
    }
    const record = asRecord(parsed);
    if (!record) throw new PaymentProviderError('SSLCommerz answered with an unexpected shape');
    return record;
  }
}
