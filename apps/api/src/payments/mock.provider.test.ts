import { describe, expect, it } from 'vitest';
import { type MockGatewayStore, MockPaymentProvider } from './mock.provider.js';

function memoryStore(): MockGatewayStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: (key) => Promise.resolve(data.get(key) ?? null),
    set: (key, value) => {
      data.set(key, value);
      return Promise.resolve();
    },
  };
}

const urls = {
  success: 'http://api/success',
  fail: 'http://api/fail',
  cancel: 'http://api/cancel',
  ipn: 'http://api/ipn',
};
const tranId = 'DFabcdef0123456789abcdef0123456789';

async function opened() {
  const provider = new MockPaymentProvider(memoryStore(), 'http://localhost:3000');
  const session = await provider.createSession({
    tranId,
    amountPoisha: 50_000,
    currency: 'BDT',
    shopName: 'Shop',
    customer: { name: 'Karim', phone: '+8801712345678' },
    urls,
  });
  return { provider, session };
}

describe('MockPaymentProvider', () => {
  it('hosts the payment page on the web app', async () => {
    const { session } = await opened();
    expect(session.gatewayUrl).toBe(`http://localhost:3000/pay/mock/${tranId}`);
  });

  it('confirms a successful payment through validation, with the session amount', async () => {
    const { provider } = await opened();
    const result = await provider.complete(tranId, 'success');
    expect(result?.fields).toMatchObject({
      status: 'VALID',
      tran_id: tranId,
      amount: '500.00',
      currency: 'BDT',
    });
    const valId = result?.fields.val_id ?? '';
    expect(await provider.validate(valId)).toMatchObject({
      valid: true,
      tranId,
      amountPoisha: 50_000,
      currency: 'BDT',
      valId,
    });
    // Asking again still confirms the same payment (like SSLCommerz VALIDATED).
    expect((await provider.validate(valId)).valid).toBe(true);
  });

  it('gives no val_id for a failure or cancellation, and refuses unknown val_ids', async () => {
    const { provider } = await opened();
    const failed = await provider.complete(tranId, 'fail');
    const cancelled = await provider.complete(tranId, 'cancel');
    expect(failed?.fields.status).toBe('FAILED');
    expect(cancelled?.fields.status).toBe('CANCELLED');
    expect(failed?.fields.val_id).toBeUndefined();
    expect(await provider.validate('MOCKVALforged')).toEqual({
      valid: false,
      reason: 'INVALID_TRANSACTION',
    });
  });

  it('knows nothing about sessions it did not open', async () => {
    const { provider } = await opened();
    expect(await provider.complete('DFunknown0000000000000000000000', 'success')).toBeNull();
  });
});
