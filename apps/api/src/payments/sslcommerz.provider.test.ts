import { describe, expect, it } from 'vitest';
import type { CreateSessionInput } from './payment-provider.js';
import {
  type FetchLike,
  SSLCOMMERZ_SANDBOX,
  SslcommerzSandboxProvider,
} from './sslcommerz.provider.js';

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(respond: (call: Call) => Response): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: (url, init) => {
      const call = { url, init };
      calls.push(call);
      return Promise.resolve(respond(call));
    },
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const credentials = { storeId: 'teststore', storePassword: 'testpass@ssl' };

const session: CreateSessionInput = {
  tranId: 'DF0123456789abcdef0123456789abcdef',
  amountPoisha: 125_050,
  currency: 'BDT',
  shopName: 'Rahim Store',
  customer: { name: 'Karim', phone: '+8801712345678' },
  urls: {
    success: 'https://api.example.com/api/payments/sslcommerz/return/success',
    fail: 'https://api.example.com/api/payments/sslcommerz/return/fail',
    cancel: 'https://api.example.com/api/payments/sslcommerz/return/cancel',
    ipn: 'https://api.example.com/api/payments/sslcommerz/ipn',
  },
};

describe('SslcommerzSandboxProvider.createSession', () => {
  it('posts the documented form fields to the sandbox and returns the gateway URL', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({
        status: 'SUCCESS',
        sessionkey: 'SESSION123',
        GatewayPageURL: 'https://sandbox.sslcommerz.com/EasyCheckOut/testcde',
      }),
    );
    const result = await new SslcommerzSandboxProvider(credentials, fetch).createSession(session);
    expect(result).toEqual({
      gatewayUrl: 'https://sandbox.sslcommerz.com/EasyCheckOut/testcde',
      sessionKey: 'SESSION123',
    });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(SSLCOMMERZ_SANDBOX.sessionUrl);
    expect(call?.init?.method).toBe('POST');
    const body = call?.init?.body;
    expect(typeof body).toBe('string');
    const form = new URLSearchParams(typeof body === 'string' ? body : '');
    expect(Object.fromEntries(form)).toMatchObject({
      store_id: 'teststore',
      store_passwd: 'testpass@ssl',
      total_amount: '1250.50',
      currency: 'BDT',
      tran_id: session.tranId,
      success_url: session.urls.success,
      fail_url: session.urls.fail,
      cancel_url: session.urls.cancel,
      ipn_url: session.urls.ipn,
      cus_name: 'Karim',
      cus_phone: '+8801712345678',
      shipping_method: 'NO',
      product_profile: 'non-physical-goods',
    });
    for (const required of ['cus_email', 'cus_add1', 'cus_city', 'cus_postcode', 'cus_country']) {
      expect(form.get(required), required).toBeTruthy();
    }
  });

  it('only ever talks to the sandbox host', () => {
    expect(SSLCOMMERZ_SANDBOX.sessionUrl.startsWith('https://sandbox.sslcommerz.com/')).toBe(true);
    expect(SSLCOMMERZ_SANDBOX.validationUrl.startsWith('https://sandbox.sslcommerz.com/')).toBe(
      true,
    );
  });

  it('refuses a failed session with the provider reason', async () => {
    const { fetch } = fakeFetch(() =>
      json({ status: 'FAILED', failedreason: 'Store Credential Error' }),
    );
    await expect(
      new SslcommerzSandboxProvider(credentials, fetch).createSession(session),
    ).rejects.toThrow(/Store Credential Error/);
  });

  it('refuses a gateway URL outside the sandbox', async () => {
    const { fetch } = fakeFetch(() =>
      json({ status: 'SUCCESS', GatewayPageURL: 'https://evil.example.com/pay' }),
    );
    await expect(
      new SslcommerzSandboxProvider(credentials, fetch).createSession(session),
    ).rejects.toThrow(/outside the sandbox/);
  });

  it('reports HTTP errors and network failures without leaking credentials', async () => {
    const http = fakeFetch(() => new Response('oops', { status: 502 }));
    await expect(
      new SslcommerzSandboxProvider(credentials, http.fetch).createSession(session),
    ).rejects.toThrow(/HTTP 502/);
    const down: FetchLike = () => Promise.reject(new TypeError('fetch failed testpass@ssl'));
    const error = await new SslcommerzSandboxProvider(credentials, down)
      .createSession(session)
      .catch((e: unknown) => e);
    expect(String(error)).toMatch(/unreachable/);
    expect(String(error)).not.toContain('testpass');
  });
});

describe('SslcommerzSandboxProvider.validate', () => {
  const validBody = {
    status: 'VALID',
    tran_id: session.tranId,
    val_id: 'VAL123',
    amount: '1250.50',
    currency: 'BDT',
    bank_tran_id: 'BANK1',
    currency_type: 'BDT',
    currency_amount: '1250.50',
  };

  it('calls the validation API with val_id and the store credentials', async () => {
    const { fetch, calls } = fakeFetch(() => json(validBody));
    const result = await new SslcommerzSandboxProvider(credentials, fetch).validate('VAL123');
    expect(result).toEqual({
      valid: true,
      tranId: session.tranId,
      amountPoisha: 125_050,
      currency: 'BDT',
      valId: 'VAL123',
      bankTranId: 'BANK1',
    });
    const url = new URL(calls[0]?.url ?? '');
    expect(`${url.origin}${url.pathname}`).toBe(SSLCOMMERZ_SANDBOX.validationUrl);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      val_id: 'VAL123',
      store_id: 'teststore',
      store_passwd: 'testpass@ssl',
      v: '1',
      format: 'json',
    });
  });

  it('accepts VALIDATED (already validated) as a real payment', async () => {
    const { fetch } = fakeFetch(() => json({ ...validBody, status: 'VALIDATED' }));
    const result = await new SslcommerzSandboxProvider(credentials, fetch).validate('VAL123');
    expect(result.valid).toBe(true);
  });

  it.each(['INVALID_TRANSACTION', 'FAILED', 'CANCELLED', 'UNATTEMPTED', 'EXPIRED'])(
    'treats status %s as not a payment',
    async (status) => {
      const { fetch } = fakeFetch(() => json({ ...validBody, status }));
      expect(await new SslcommerzSandboxProvider(credentials, fetch).validate('VAL123')).toEqual({
        valid: false,
        reason: status,
      });
    },
  );

  it('reports an inexact amount as null so the caller rejects it', async () => {
    const { fetch } = fakeFetch(() =>
      json({ ...validBody, amount: '1250.505', currency_amount: undefined }),
    );
    const result = await new SslcommerzSandboxProvider(credentials, fetch).validate('VAL123');
    expect(result).toMatchObject({ valid: true, amountPoisha: null });
  });

  it('refuses a payment charged in another currency', async () => {
    const { fetch } = fakeFetch(() =>
      json({ ...validBody, currency_type: 'USD', currency_amount: '10.00' }),
    );
    expect(await new SslcommerzSandboxProvider(credentials, fetch).validate('VAL123')).toEqual({
      valid: false,
      reason: 'CURRENCY_CONVERTED',
    });
  });

  it('refuses an incomplete answer', async () => {
    const { fetch } = fakeFetch(() => json({ status: 'VALID', amount: '10.00' }));
    expect(await new SslcommerzSandboxProvider(credentials, fetch).validate('VAL123')).toEqual({
      valid: false,
      reason: 'INCOMPLETE_RESPONSE',
    });
  });
});
