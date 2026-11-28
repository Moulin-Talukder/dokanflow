import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { withDbContext } from '@dokanflow/db';
import {
  apiErrorSchema,
  ledgerListResponseSchema,
  type PaymentIntent,
  paymentIntentListResponseSchema,
  paymentIntentSchema,
  publicPaymentIntentSchema,
} from '@dokanflow/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/infra/prisma.service.js';
import { RedisService } from '../src/infra/redis.service.js';
import { fixtures } from './fixtures.js';
import { createTestApp, registerOwner, resetRateLimits, type TestApp } from './helpers.js';

/**
 * Online payment of dues with the mock provider: payment links, callbacks that
 * are confirmed only through the provider's validation API, exactly-once
 * recording under duplicate and concurrent callbacks, forged and mismatched
 * callbacks, permissions and tenant isolation.
 */
describe('online payments (integration)', () => {
  let testApp: TestApp;
  let app: INestApplication;
  let server: Server;
  let f: ReturnType<typeof fixtures>;

  beforeAll(async () => {
    testApp = await createTestApp({
      API_PUBLIC_URL: 'http://api.test.local',
      WEB_PUBLIC_URL: 'http://web.test.local',
    });
    ({ app, server } = testApp);
    f = fixtures(server);
  });

  beforeEach(async () => {
    await resetRateLimits(testApp);
  });

  afterAll(async () => {
    await app.close();
  });

  interface Shop {
    token: string;
    tenantId: string;
    customerId: string;
  }

  /** A shop whose customer owes `owed` poisha. */
  async function shopWithDue(label: string, owed = 50_000): Promise<Shop> {
    const owner = await registerOwner(server, label);
    const item = await f.product(owner.accessToken, 10, owed);
    const c = await f.customer(owner.accessToken);
    await f.chargeDue(owner.accessToken, c.id, item, 1);
    return {
      token: owner.accessToken,
      tenantId: owner.body.session.tenant.id,
      customerId: c.id,
    };
  }

  async function link(shop: Shop, amountPoisha: number): Promise<PaymentIntent> {
    const res = await request(server)
      .post(`/api/customers/${shop.customerId}/payment-links`)
      .set(...f.auth(shop.token))
      .send({ amountPoisha })
      .expect(201);
    return paymentIntentSchema.parse(res.body);
  }

  const complete = (tranId: string, outcome: 'success' | 'fail' | 'cancel') =>
    request(server).post(`/api/payments/mock/${tranId}/complete`).send({ outcome });

  const ipn = (fields: Record<string, string>, provider = 'mock') =>
    request(server).post(`/api/payments/${provider}/ipn`).type('form').send(fields);

  async function intentStatus(shop: Shop, intentId: string) {
    const res = await request(server)
      .get(`/api/customers/${shop.customerId}/payment-links`)
      .set(...f.auth(shop.token))
      .expect(200);
    return paymentIntentListResponseSchema.parse(res.body).items.find((i) => i.id === intentId)
      ?.status;
  }

  async function onlinePayments(shop: Shop) {
    const res = await request(server)
      .get(`/api/customers/${shop.customerId}/ledger?pageSize=100`)
      .set(...f.auth(shop.token))
      .expect(200);
    return ledgerListResponseSchema
      .parse(res.body)
      .items.filter((e) => e.payment?.method === 'online');
  }

  async function callbackOutcomes(shop: Shop, intentId: string): Promise<string[]> {
    const prisma = app.get(PrismaService).client;
    const rows = await withDbContext(prisma, { tenantId: shop.tenantId, userId: null }, (tx) =>
      tx.paymentCallback.findMany({
        where: { paymentIntentId: intentId },
        orderBy: { receivedAt: 'asc' },
        select: { outcome: true },
      }),
    );
    return rows.map((r) => r.outcome);
  }

  /** Plants a validation record in the mock gateway, as if it had confirmed this payment. */
  async function plantValidation(record: { tranId: string; amount: string; currency: string }) {
    const valId = `MOCKVALplanted${randomUUID().replaceAll('-', '')}`;
    await app
      .get(RedisService)
      .client.set(`mockpay:val:${valId}`, JSON.stringify({ ...record, validations: 0 }), 'EX', 600);
    return valId;
  }

  describe('payment links', () => {
    it('opens a mock gateway session for up to the balance, with a random tran_id', async () => {
      const shop = await shopWithDue('link');
      const intent = await link(shop, 20_000);
      expect(intent).toMatchObject({
        provider: 'mock',
        amountPoisha: 20_000,
        currency: 'BDT',
        status: 'pending',
        completedAt: null,
      });
      expect(intent.tranId).toMatch(/^DF[0-9a-f]{32}$/);
      expect(intent.gatewayUrl).toBe(`http://web.test.local/pay/mock/${intent.tranId}`);

      const pub = await request(server).get(`/api/payments/intents/${intent.tranId}`).expect(200);
      expect(publicPaymentIntentSchema.parse(pub.body)).toMatchObject({
        tranId: intent.tranId,
        amountPoisha: 20_000,
        status: 'pending',
      });
      await request(server)
        .get(`/api/payments/intents/DF${'0'.repeat(32)}`)
        .expect(404);
    });

    it('refuses more than the customer owes, and less than the gateway minimum', async () => {
      const shop = await shopWithDue('link-limits', 50_000);
      const over = await request(server)
        .post(`/api/customers/${shop.customerId}/payment-links`)
        .set(...f.auth(shop.token))
        .send({ amountPoisha: 50_001 })
        .expect(409);
      expect(apiErrorSchema.parse(over.body).error.code).toBe('OVERPAYMENT');
      await request(server)
        .post(`/api/customers/${shop.customerId}/payment-links`)
        .set(...f.auth(shop.token))
        .send({ amountPoisha: 999 })
        .expect(400);
    });

    it('lets cashiers create links, and never across shops', async () => {
      const shop = await shopWithDue('link-perm');
      const cashier = await f.staffToken(shop.token, 'cashier');
      await request(server)
        .post(`/api/customers/${shop.customerId}/payment-links`)
        .set(...f.auth(cashier))
        .send({ amountPoisha: 10_000 })
        .expect(201);
      const other = await registerOwner(server, 'link-other');
      await request(server)
        .post(`/api/customers/${shop.customerId}/payment-links`)
        .set(...f.auth(other.accessToken))
        .send({ amountPoisha: 10_000 })
        .expect(404);
      await request(server)
        .get(`/api/customers/${shop.customerId}/payment-links`)
        .set(...f.auth(other.accessToken))
        .expect(404);
      await request(server)
        .post(`/api/customers/${shop.customerId}/payment-links`)
        .send({ amountPoisha: 10_000 })
        .expect(401);
    });
  });

  describe('confirming payments', () => {
    it('records a validated payment once: IPN, browser return and repeats', async () => {
      const shop = await shopWithDue('pay-once', 50_000);
      const intent = await link(shop, 20_000);

      const done = await complete(intent.tranId, 'success').expect(200);
      const { returnUrl, fields } = done.body as {
        returnUrl: string;
        fields: Record<string, string>;
      };
      expect(returnUrl).toBe('http://api.test.local/api/payments/mock/return/success');
      expect(await intentStatus(shop, intent.id)).toBe('succeeded');
      expect(await f.balanceOf(shop.token, shop.customerId)).toBe(30_000);

      // The browser posts back to the success URL; then the gateway repeats the IPN.
      const back = await request(server)
        .post('/api/payments/mock/return/success')
        .type('form')
        .send(fields)
        .expect(303);
      expect(back.headers.location).toBe(
        `http://web.test.local/pay/result?tranId=${intent.tranId}&outcome=success`,
      );
      await ipn(fields).expect(200);
      await ipn(fields).expect(200);

      expect(await f.balanceOf(shop.token, shop.customerId)).toBe(30_000);
      const online = await onlinePayments(shop);
      expect(online).toHaveLength(1);
      expect(online[0]).toMatchObject({ type: 'payment', amountPoisha: -20_000 });
      expect(await callbackOutcomes(shop, intent.id)).toEqual([
        'confirmed',
        'already_confirmed',
        'already_confirmed',
        'already_confirmed',
      ]);
      const pub = await request(server).get(`/api/payments/intents/${intent.tranId}`).expect(200);
      expect(publicPaymentIntentSchema.parse(pub.body).status).toBe('succeeded');
    });

    it('records the payment exactly once under concurrent duplicate callbacks', async () => {
      const shop = await shopWithDue('pay-race', 50_000);
      const intent = await link(shop, 15_000);
      const valId = await plantValidation({
        tranId: intent.tranId,
        amount: '150.00',
        currency: 'BDT',
      });
      const fields = {
        tran_id: intent.tranId,
        val_id: valId,
        amount: '150.00',
        currency: 'BDT',
        status: 'VALID',
      };
      const results = await Promise.all([
        ...Array.from({ length: 6 }, () => ipn(fields)),
        ...Array.from({ length: 3 }, () =>
          request(server).post('/api/payments/mock/return/success').type('form').send(fields),
        ),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([
        200, 200, 200, 200, 200, 200, 303, 303, 303,
      ]);
      expect(await onlinePayments(shop)).toHaveLength(1);
      expect(await f.balanceOf(shop.token, shop.customerId)).toBe(35_000);
      const outcomes = await callbackOutcomes(shop, intent.id);
      expect(outcomes.filter((o) => o === 'confirmed')).toHaveLength(1);
      expect(outcomes).toHaveLength(9);
    });

    it('ignores forged callbacks: unknown transactions, made-up val_ids and missing val_ids', async () => {
      const shop = await shopWithDue('pay-forged', 50_000);
      const intent = await link(shop, 20_000);

      await ipn({ tran_id: `DF${'f'.repeat(32)}`, val_id: 'X', status: 'VALID' }).expect(200);
      await ipn({ tran_id: '<script>', status: 'VALID' }).expect(200);
      await ipn({
        tran_id: intent.tranId,
        val_id: 'MOCKVALforged',
        amount: '200.00',
        currency: 'BDT',
        status: 'VALID',
      }).expect(200);
      await ipn({ tran_id: intent.tranId, amount: '200.00', status: 'VALID' }).expect(200);
      // The browser's word alone counts for nothing either.
      await request(server)
        .post('/api/payments/mock/return/success')
        .type('form')
        .send({ tran_id: intent.tranId, val_id: 'MOCKVALforged2', status: 'VALID' })
        .expect(303);
      // A different provider's endpoint cannot confirm a mock intent.
      await ipn({ tran_id: intent.tranId, val_id: 'X' }, 'sslcommerz').expect(200);
      await ipn({ tran_id: intent.tranId }, 'paypal').expect(404);

      expect(await intentStatus(shop, intent.id)).toBe('pending');
      expect(await onlinePayments(shop)).toHaveLength(0);
      expect(await f.balanceOf(shop.token, shop.customerId)).toBe(50_000);
      expect(await callbackOutcomes(shop, intent.id)).toEqual([
        'not_valid',
        'missing_val_id',
        'not_valid',
        'wrong_provider',
      ]);
    });

    it('rejects a validated payment whose amount, currency or transaction differs', async () => {
      const shop = await shopWithDue('pay-mismatch', 50_000);
      const intent = await link(shop, 20_000);
      const other = await link(shop, 10_000);

      const cases = [
        { tranId: intent.tranId, amount: '199.99', currency: 'BDT' },
        { tranId: intent.tranId, amount: '20.00', currency: 'BDT' },
        { tranId: intent.tranId, amount: '200.00', currency: 'USD' },
        { tranId: intent.tranId, amount: '200.001', currency: 'BDT' },
        // A real payment for another intent, replayed against this one.
        { tranId: other.tranId, amount: '200.00', currency: 'BDT' },
      ];
      for (const record of cases) {
        const valId = await plantValidation(record);
        // The callback claims the right amount; only the provider's answer counts.
        await ipn({
          tran_id: intent.tranId,
          val_id: valId,
          amount: '200.00',
          currency: 'BDT',
          status: 'VALID',
        }).expect(200);
      }
      expect(await intentStatus(shop, intent.id)).toBe('pending');
      expect(await intentStatus(shop, other.id)).toBe('pending');
      expect(await onlinePayments(shop)).toHaveLength(0);
      expect(await callbackOutcomes(shop, intent.id)).toEqual(
        Array.from({ length: cases.length }, () => 'rejected_mismatch'),
      );
    });

    it('keeps a failed or cancelled payment pending, and the payer can still pay', async () => {
      const shop = await shopWithDue('pay-fail', 50_000);
      const intent = await link(shop, 20_000);
      for (const outcome of ['fail', 'cancel'] as const) {
        const res = await complete(intent.tranId, outcome).expect(200);
        const { returnUrl, fields } = res.body as {
          returnUrl: string;
          fields: Record<string, string>;
        };
        expect(returnUrl).toBe(`http://api.test.local/api/payments/mock/return/${outcome}`);
        const back = await request(server)
          .post(`/api/payments/mock/return/${outcome}`)
          .type('form')
          .send(fields)
          .expect(303);
        expect(back.headers.location).toContain(`outcome=${outcome}`);
      }
      expect(await intentStatus(shop, intent.id)).toBe('pending');
      expect(await callbackOutcomes(shop, intent.id)).toEqual(['recorded', 'recorded']);

      await complete(intent.tranId, 'success').expect(200);
      expect(await intentStatus(shop, intent.id)).toBe('succeeded');
      expect(await f.balanceOf(shop.token, shop.customerId)).toBe(30_000);
    });

    it('accepts a confirmed payment even if the due was settled meanwhile, as store credit', async () => {
      const shop = await shopWithDue('pay-credit', 30_000);
      const intent = await link(shop, 30_000);
      await request(server)
        .post(`/api/customers/${shop.customerId}/payments`)
        .set(...f.auth(shop.token))
        .set('idempotency-key', randomUUID())
        .send({ method: 'cash', amountPoisha: 30_000 })
        .expect(201);
      await complete(intent.tranId, 'success').expect(200);
      expect(await f.balanceOf(shop.token, shop.customerId)).toBe(-30_000);
      expect(await onlinePayments(shop)).toHaveLength(1);
    });

    it("keeps one shop's payments out of another shop", async () => {
      const a = await shopWithDue('pay-iso-a', 50_000);
      const b = await shopWithDue('pay-iso-b', 50_000);
      const intent = await link(a, 20_000);
      await complete(intent.tranId, 'success').expect(200);
      expect(await f.balanceOf(a.token, a.customerId)).toBe(30_000);
      expect(await f.balanceOf(b.token, b.customerId)).toBe(50_000);
      const prisma = app.get(PrismaService).client;
      const seenByB = await withDbContext(
        prisma,
        { tenantId: b.tenantId, userId: null },
        async (tx) => ({
          intents: await tx.paymentIntent.count({ where: { id: intent.id } }),
          callbacks: await tx.paymentCallback.count({ where: { paymentIntentId: intent.id } }),
          payments: await tx.duePayment.count({ where: { paymentIntentId: intent.id } }),
        }),
      );
      expect(seenByB).toEqual({ intents: 0, callbacks: 0, payments: 0 });
    });
  });
});
