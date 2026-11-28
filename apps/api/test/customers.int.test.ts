import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import {
  apiErrorSchema,
  collectDueResponseSchema,
  customerListResponseSchema,
  duesListResponseSchema,
  ledgerListResponseSchema,
  saleSchema,
  statementSchema,
} from '@dokanflow/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp, registerOwner, resetRateLimits, type TestApp } from './helpers.js';

/**
 * Customers, split payments, credit limits, due collection, the ledger and
 * statements over HTTP against real Postgres, including concurrency, idempotency,
 * role permissions and tenant isolation.
 */
describe('customers and dues (integration)', () => {
  let testApp: TestApp;
  let app: INestApplication;
  let server: Server;
  let f: ReturnType<typeof fixtures>;

  beforeAll(async () => {
    testApp = await createTestApp();
    ({ app, server } = testApp);
    f = fixtures(server);
  });

  beforeEach(async () => {
    await resetRateLimits(testApp);
  });

  afterAll(async () => {
    await app.close();
  });

  const collect = (token: string, customerId: string, body: object, key = randomUUID()) =>
    request(server)
      .post(`/api/customers/${customerId}/payments`)
      .set(...f.auth(token))
      .set('idempotency-key', key)
      .send(body);

  async function ledgerSum(token: string, customerId: string) {
    const res = await request(server)
      .get(`/api/customers/${customerId}/ledger?pageSize=100`)
      .set(...f.auth(token))
      .expect(200);
    const ledger = ledgerListResponseSchema.parse(res.body);
    return {
      entries: ledger.items,
      sum: ledger.items.reduce((s, e) => s + e.amountPoisha, 0),
    };
  }

  describe('customers', () => {
    it('creates with a normalized phone, unique per shop, and searches by name or phone', async () => {
      const owner = await registerOwner(server, 'cust-crud');
      const created = await f.customer(owner.accessToken, {
        name: 'Abdul Karim',
        phone: '017-1234 5678',
        address: 'Mirpur 10',
      });
      expect(created).toMatchObject({
        name: 'Abdul Karim',
        phone: '+8801712345678',
        address: 'Mirpur 10',
        creditLimitPoisha: null,
        balancePoisha: 0,
        archived: false,
      });
      const dup = await request(server)
        .post('/api/customers')
        .set(...f.auth(owner.accessToken))
        .send({ name: 'Other', phone: '+8801712345678' })
        .expect(409);
      expect(apiErrorSchema.parse(dup.body).error.code).toBe('CONFLICT');
      await f.customer(owner.accessToken, { name: 'Bilkis Begum' });

      const search = async (q: string) =>
        customerListResponseSchema
          .parse(
            (
              await request(server)
                .get('/api/customers')
                .query({ search: q })
                .set(...f.auth(owner.accessToken))
                .expect(200)
            ).body,
          )
          .items.map((c) => c.name);
      expect(await search('karim')).toEqual(['Abdul Karim']);
      expect(await search('01712345678')).toEqual(['Abdul Karim']);
      expect(await search('+880 1712')).toEqual(['Abdul Karim']);
      expect(await search('5678')).toEqual(['Abdul Karim']);
      expect(await search('nobody')).toEqual([]);

      const page = customerListResponseSchema.parse(
        (
          await request(server)
            .get('/api/customers?pageSize=1&page=2')
            .set(...f.auth(owner.accessToken))
            .expect(200)
        ).body,
      );
      expect(page).toMatchObject({ page: 2, pageSize: 1, total: 2 });
      expect(page.items.map((c) => c.name)).toEqual(['Bilkis Begum']);
    });

    it('archives instead of deleting, and hides archived customers unless asked', async () => {
      const owner = await registerOwner(server, 'cust-archive');
      const c = await f.customer(owner.accessToken);
      await request(server)
        .patch(`/api/customers/${c.id}`)
        .set(...f.auth(owner.accessToken))
        .send({ archived: true })
        .expect(200);
      await request(server)
        .delete(`/api/customers/${c.id}`)
        .set(...f.auth(owner.accessToken))
        .expect(404);
      const list = (q: string) =>
        request(server)
          .get(`/api/customers${q}`)
          .set(...f.auth(owner.accessToken))
          .expect(200)
          .then((r) => customerListResponseSchema.parse(r.body).total);
      expect(await list('')).toBe(0);
      expect(await list('?includeArchived=true')).toBe(1);

      // An archived customer cannot be put on a new sale.
      const item = await f.product(owner.accessToken, 5);
      const res = await f
        .sell(
          owner.accessToken,
          f.saleBody(item, 1, { payment: { method: 'due' } }, { customerId: c.id }),
        )
        .expect(409);
      expect(apiErrorSchema.parse(res.body).error.message).toMatch(/archived/);
    });

    it('lets cashiers add customers but only owners and managers set credit limits', async () => {
      const owner = await registerOwner(server, 'cust-perm');
      const cashier = await f.staffToken(owner.accessToken, 'cashier');
      const manager = await f.staffToken(owner.accessToken, 'manager');
      const c = await f.customer(cashier);
      await request(server)
        .post('/api/customers')
        .set(...f.auth(cashier))
        .send({ name: 'Limit', phone: '01811111111', creditLimitPoisha: 5000 })
        .expect(403);
      await request(server)
        .patch(`/api/customers/${c.id}`)
        .set(...f.auth(cashier))
        .send({ creditLimitPoisha: 5000 })
        .expect(403);
      await request(server)
        .patch(`/api/customers/${c.id}`)
        .set(...f.auth(cashier))
        .send({ name: 'Renamed by cashier' })
        .expect(200);
      const limited = await request(server)
        .patch(`/api/customers/${c.id}`)
        .set(...f.auth(manager))
        .send({ creditLimitPoisha: 5000 })
        .expect(200);
      expect(limited.body).toMatchObject({ name: 'Renamed by cashier', creditLimitPoisha: 5000 });
    });
  });

  describe('split payments at the POS', () => {
    it('splits a sale across cash, card, wallet and due, charging the due to the customer', async () => {
      const owner = await registerOwner(server, 'split');
      const item = await f.product(owner.accessToken, 10, 25_000);
      const c = await f.customer(owner.accessToken);
      const total = f.totalOf(item, 2); // 500.00
      const res = await f
        .sell(
          owner.accessToken,
          f.saleBody(
            item,
            2,
            {
              payments: [
                { method: 'cash', amountPoisha: 10_000, tenderedPoisha: 20_000 },
                { method: 'card', amountPoisha: 15_000, reference: 'VISA-4242' },
                { method: 'mobile_wallet', amountPoisha: 5_000, reference: '8N7A6B5C4D' },
                { method: 'due', amountPoisha: total - 30_000 },
              ],
            },
            { customerId: c.id },
          ),
        )
        .expect(201);
      const sale = saleSchema.parse(res.body);
      expect(sale).toMatchObject({
        totalPoisha: 50_000,
        paidPoisha: 30_000,
        duePoisha: 20_000,
        customer: { id: c.id, name: c.name, phone: c.phone },
        creditOverride: null,
      });
      expect(sale.payments).toEqual([
        {
          method: 'cash',
          amountPoisha: 10_000,
          tenderedPoisha: 20_000,
          changePoisha: 10_000,
          reference: null,
        },
        {
          method: 'card',
          amountPoisha: 15_000,
          tenderedPoisha: null,
          changePoisha: null,
          reference: 'VISA-4242',
        },
        {
          method: 'mobile_wallet',
          amountPoisha: 5_000,
          tenderedPoisha: null,
          changePoisha: null,
          reference: '8N7A6B5C4D',
        },
        {
          method: 'due',
          amountPoisha: 20_000,
          tenderedPoisha: null,
          changePoisha: null,
          reference: null,
        },
      ]);
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(20_000);
      const { entries } = await ledgerSum(owner.accessToken, c.id);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        type: 'sale_due',
        amountPoisha: 20_000,
        balanceAfterPoisha: 20_000,
        sale: { id: sale.id, invoiceNumber: sale.invoiceNumber },
      });
    });

    it('takes a whole sale by card or wallet with a reference, and attaches a customer without a due', async () => {
      const owner = await registerOwner(server, 'single-method');
      const item = await f.product(owner.accessToken, 10);
      const c = await f.customer(owner.accessToken);
      const res = await f
        .sell(
          owner.accessToken,
          f.saleBody(
            item,
            1,
            { payment: { method: 'mobile_wallet', reference: 'BKASH9XY' } },
            { customerId: c.id },
          ),
        )
        .expect(201);
      expect(saleSchema.parse(res.body)).toMatchObject({
        duePoisha: 0,
        customer: { id: c.id },
        payments: [{ method: 'mobile_wallet', reference: 'BKASH9XY' }],
      });
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(0);
    });

    it('refuses a due without a customer, splits that do not add up, short cash and repeated methods', async () => {
      const owner = await registerOwner(server, 'split-bad');
      const item = await f.product(owner.accessToken, 10, 10_000);
      const noCustomer = await f
        .sell(owner.accessToken, f.saleBody(item, 1, { payment: { method: 'due' } }))
        .expect(400);
      expect(apiErrorSchema.parse(noCustomer.body).error.issues?.[0]?.path).toBe('customerId');

      const mismatch = await f
        .sell(
          owner.accessToken,
          f.saleBody(item, 1, {
            payments: [
              { method: 'cash', amountPoisha: 5_000, tenderedPoisha: 5_000 },
              { method: 'card', amountPoisha: 4_000, reference: null },
            ],
          }),
        )
        .expect(400);
      expect(apiErrorSchema.parse(mismatch.body).error.issues?.[0]?.path).toBe('payments');

      const short = await f
        .sell(
          owner.accessToken,
          f.saleBody(item, 1, {
            payments: [
              { method: 'card', amountPoisha: 4_000, reference: null },
              { method: 'cash', amountPoisha: 6_000, tenderedPoisha: 5_000 },
            ],
          }),
        )
        .expect(400);
      expect(apiErrorSchema.parse(short.body).error.issues?.[0]?.path).toBe(
        'payments.1.tenderedPoisha',
      );

      await f
        .sell(
          owner.accessToken,
          f.saleBody(item, 1, {
            payments: [
              { method: 'card', amountPoisha: 5_000, reference: null },
              { method: 'card', amountPoisha: 5_000, reference: null },
            ],
          }),
        )
        .expect(400);
      // Nothing was sold.
      const product = await request(server)
        .get(`/api/products/${item.id}`)
        .set(...f.auth(owner.accessToken))
        .expect(200);
      expect((product.body as { stockQuantity: number }).stockQuantity).toBe(10);
    });
  });

  describe('credit limits', () => {
    it('refuses a due over the limit, and accepts it with an owner or manager override and a reason', async () => {
      const owner = await registerOwner(server, 'credit');
      const cashier = await f.staffToken(owner.accessToken, 'cashier');
      const manager = await f.staffToken(owner.accessToken, 'manager');
      const item = await f.product(owner.accessToken, 20, 10_000);
      const c = await f.customer(owner.accessToken, { creditLimitPoisha: 25_000 });

      await f.chargeDue(cashier, c.id, item, 2); // 200.00, within the limit
      const due = (extra: Record<string, unknown> = {}) =>
        f.saleBody(item, 1, { payment: { method: 'due' } }, { customerId: c.id, ...extra });

      const refused = await f.sell(cashier, due()).expect(409);
      const error = apiErrorSchema.parse(refused.body).error;
      expect(error.code).toBe('CREDIT_LIMIT_EXCEEDED');
      expect(error.message).toMatch(/300\.00.*250\.00/);
      expect(error.issues?.[0]?.path).toBe('creditOverride');

      // A cashier cannot override, even with a reason.
      await f.sell(cashier, due({ creditOverride: { reason: 'Regular customer' } })).expect(403);
      await f.sell(manager, due({ creditOverride: { reason: 'ok' } })).expect(400);

      const accepted = await f
        .sell(manager, due({ creditOverride: { reason: 'Regular customer, pays Friday' } }))
        .expect(201);
      expect(saleSchema.parse(accepted.body).creditOverride).toMatchObject({
        reason: 'Regular customer, pays Friday',
      });
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(30_000);

      // Paying some back makes room again without an override.
      await collect(cashier, c.id, { method: 'cash', amountPoisha: 15_000 }).expect(201);
      await f.sell(cashier, due()).expect(201);
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(25_000);
    });

    it('checks concurrent dues for one customer one at a time', async () => {
      const owner = await registerOwner(server, 'credit-race');
      const item = await f.product(owner.accessToken, 50, 10_000);
      const c = await f.customer(owner.accessToken, { creditLimitPoisha: 30_000 });
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          f.sell(
            owner.accessToken,
            f.saleBody(item, 1, { payment: { method: 'due' } }, { customerId: c.id }),
          ),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      expect(results.filter((r) => r.status === 409)).toHaveLength(3);
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(30_000);
    });
  });

  describe('collecting dues', () => {
    it('collects in part and in full, refuses overpayment, and keeps the balance equal to the ledger', async () => {
      const owner = await registerOwner(server, 'collect');
      const item = await f.product(owner.accessToken, 10, 10_000);
      const c = await f.customer(owner.accessToken);
      await f.chargeDue(owner.accessToken, c.id, item, 3); // 300.00

      const part = await collect(owner.accessToken, c.id, {
        method: 'mobile_wallet',
        amountPoisha: 12_550,
        reference: 'BK7Q2X',
      }).expect(201);
      expect(collectDueResponseSchema.parse(part.body)).toMatchObject({
        balancePoisha: 17_450,
        payment: { method: 'mobile_wallet', amountPoisha: 12_550, reference: 'BK7Q2X' },
      });

      const over = await collect(owner.accessToken, c.id, {
        method: 'cash',
        amountPoisha: 17_451,
      }).expect(409);
      expect(apiErrorSchema.parse(over.body).error).toMatchObject({
        code: 'OVERPAYMENT',
        message: expect.stringMatching(/174\.50/) as unknown,
      });

      await collect(owner.accessToken, c.id, { method: 'cash', amountPoisha: 17_450 }).expect(201);
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(0);
      await collect(owner.accessToken, c.id, { method: 'cash', amountPoisha: 1 }).expect(409);

      const { entries, sum } = await ledgerSum(owner.accessToken, c.id);
      expect(sum).toBe(0);
      expect(entries.map((e) => [e.type, e.amountPoisha, e.balanceAfterPoisha])).toEqual([
        ['payment', -17_450, 0],
        ['payment', -12_550, 17_450],
        ['sale_due', 30_000, 30_000],
      ]);
      expect(entries[1]?.payment).toMatchObject({ method: 'mobile_wallet', reference: 'BK7Q2X' });
    });

    it('is idempotent: a retried key records the payment once; a reused key is refused', async () => {
      const owner = await registerOwner(server, 'collect-idem');
      const item = await f.product(owner.accessToken, 10, 10_000);
      const c = await f.customer(owner.accessToken);
      await f.chargeDue(owner.accessToken, c.id, item, 2);
      const key = randomUUID();
      const body = { method: 'cash', amountPoisha: 5_000 };

      const first = await collect(owner.accessToken, c.id, body, key).expect(201);
      const retries = await Promise.all(
        Array.from({ length: 4 }, () => collect(owner.accessToken, c.id, body, key)),
      );
      for (const retry of retries) {
        expect(retry.status).toBe(200);
        expect(retry.headers['idempotent-replayed']).toBe('true');
        expect(collectDueResponseSchema.parse(retry.body).payment.id).toBe(
          collectDueResponseSchema.parse(first.body).payment.id,
        );
      }
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(15_000);

      const reused = await collect(owner.accessToken, c.id, { ...body, amountPoisha: 4_000 }, key);
      expect(reused.status).toBe(409);
      expect(apiErrorSchema.parse(reused.body).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
      await request(server)
        .post(`/api/customers/${c.id}/payments`)
        .set(...f.auth(owner.accessToken))
        .send(body)
        .expect(400);
    });

    it('keeps the ledger and balance consistent under concurrent collections', async () => {
      const owner = await registerOwner(server, 'collect-race');
      const item = await f.product(owner.accessToken, 10, 10_000);
      const c = await f.customer(owner.accessToken);
      await f.chargeDue(owner.accessToken, c.id, item, 1); // 100.00
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          collect(owner.accessToken, c.id, { method: 'cash', amountPoisha: 3_000 }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      for (const r of results.filter((x) => x.status !== 201)) {
        expect(r.status).toBe(409);
        expect(apiErrorSchema.parse(r.body).error.code).toBe('OVERPAYMENT');
      }
      const balance = await f.balanceOf(owner.accessToken, c.id);
      expect(balance).toBe(1_000);
      expect((await ledgerSum(owner.accessToken, c.id)).sum).toBe(balance);
    });
  });

  describe('voids', () => {
    it('reverses the due exactly once, even when voided concurrently', async () => {
      const owner = await registerOwner(server, 'void-due');
      const item = await f.product(owner.accessToken, 10, 10_000);
      const c = await f.customer(owner.accessToken);
      const res = await f
        .sell(
          owner.accessToken,
          f.saleBody(
            item,
            2,
            {
              payments: [
                { method: 'cash', amountPoisha: 5_000, tenderedPoisha: 5_000 },
                { method: 'due', amountPoisha: 15_000 },
              ],
            },
            { customerId: c.id },
          ),
        )
        .expect(201);
      const saleId = (res.body as { id: string }).id;
      await f.chargeDue(owner.accessToken, c.id, item, 1);
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(25_000);

      const voids = await Promise.all(
        Array.from({ length: 4 }, () =>
          request(server)
            .post(`/api/sales/${saleId}/void`)
            .set(...f.auth(owner.accessToken))
            .send({ reason: 'Customer returned everything' }),
        ),
      );
      expect(voids.filter((v) => v.status === 200)).toHaveLength(1);
      expect(voids.filter((v) => v.status === 409)).toHaveLength(3);

      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(10_000);
      const { entries, sum } = await ledgerSum(owner.accessToken, c.id);
      expect(sum).toBe(10_000);
      const reversals = entries.filter((e) => e.type === 'sale_void');
      expect(reversals).toHaveLength(1);
      expect(reversals[0]).toMatchObject({ amountPoisha: -15_000, sale: { id: saleId } });
    });

    it('leaves store credit when an already-paid due is voided', async () => {
      const owner = await registerOwner(server, 'void-credit');
      const item = await f.product(owner.accessToken, 10, 10_000);
      const c = await f.customer(owner.accessToken);
      const sale = await f.chargeDue(owner.accessToken, c.id, item, 1);
      await collect(owner.accessToken, c.id, { method: 'cash', amountPoisha: 10_000 }).expect(201);
      await request(server)
        .post(`/api/sales/${sale.id}/void`)
        .set(...f.auth(owner.accessToken))
        .send({ reason: 'Wrong customer' })
        .expect(200);
      expect(await f.balanceOf(owner.accessToken, c.id)).toBe(-10_000);
      // Nothing more can be collected.
      await collect(owner.accessToken, c.id, { method: 'cash', amountPoisha: 1 }).expect(409);
    });
  });

  describe('statements and the dues list', () => {
    it('gives an opening balance, the entries in range and the closing balance', async () => {
      const owner = await registerOwner(server, 'statement');
      const item = await f.product(owner.accessToken, 10, 10_000);
      const c = await f.customer(owner.accessToken);
      await f.chargeDue(owner.accessToken, c.id, item, 3);
      await collect(owner.accessToken, c.id, { method: 'card', amountPoisha: 7_500 }).expect(201);

      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
      const res = await request(server)
        .get(`/api/customers/${c.id}/statement`)
        .query({ from: today, to: today })
        .set(...f.auth(owner.accessToken))
        .expect(200);
      const statement = statementSchema.parse(res.body);
      expect(statement).toMatchObject({
        from: today,
        to: today,
        openingBalancePoisha: 0,
        chargesPoisha: 30_000,
        creditsPoisha: 7_500,
        closingBalancePoisha: 22_500,
        customer: { id: c.id, balancePoisha: 22_500 },
      });
      expect(statement.entries.map((e) => e.type)).toEqual(['sale_due', 'payment']);

      // A later range starts from the balance brought forward.
      const later = statementSchema.parse(
        (
          await request(server)
            .get(`/api/customers/${c.id}/statement`)
            .query({ from: '2099-01-01', to: '2099-01-31' })
            .set(...f.auth(owner.accessToken))
            .expect(200)
        ).body,
      );
      expect(later).toMatchObject({
        openingBalancePoisha: 22_500,
        closingBalancePoisha: 22_500,
        entries: [],
      });
      await request(server)
        .get(`/api/customers/${c.id}/statement`)
        .query({ from: '2026-02-01', to: '2026-01-01' })
        .set(...f.auth(owner.accessToken))
        .expect(400);
    });

    it('lists customers who owe, largest first, with the total outstanding', async () => {
      const owner = await registerOwner(server, 'dues-list');
      const item = await f.product(owner.accessToken, 20, 10_000);
      const small = await f.customer(owner.accessToken, { name: 'Small' });
      const big = await f.customer(owner.accessToken, { name: 'Big' });
      const settled = await f.customer(owner.accessToken, { name: 'Settled' });
      await f.chargeDue(owner.accessToken, small.id, item, 1);
      await f.chargeDue(owner.accessToken, big.id, item, 4);
      await f.chargeDue(owner.accessToken, settled.id, item, 1);
      await collect(owner.accessToken, settled.id, { method: 'cash', amountPoisha: 10_000 }).expect(
        201,
      );
      const res = await request(server)
        .get('/api/dues')
        .set(...f.auth(owner.accessToken))
        .expect(200);
      const dues = duesListResponseSchema.parse(res.body);
      expect(dues.items.map((c) => [c.name, c.balancePoisha])).toEqual([
        ['Big', 40_000],
        ['Small', 10_000],
      ]);
      expect(dues).toMatchObject({ total: 2, totalOutstandingPoisha: 50_000 });
    });
  });

  describe('tenant isolation', () => {
    it("never shows, changes, charges or collects another shop's customer", async () => {
      const a = await registerOwner(server, 'iso-a');
      const b = await registerOwner(server, 'iso-b');
      const itemA = await f.product(a.accessToken, 10, 10_000);
      const itemB = await f.product(b.accessToken, 10, 10_000);
      const c = await f.customer(a.accessToken);
      await f.chargeDue(a.accessToken, c.id, itemA, 2);
      const tokenB = b.accessToken;

      const asB = (method: 'get' | 'patch' | 'post', path: string, body?: object) => {
        const req = request(server)
          [method](path)
          .set(...f.auth(tokenB));
        return body ? req.set('idempotency-key', randomUUID()).send(body) : req;
      };
      await asB('get', `/api/customers/${c.id}`).expect(404);
      await asB('patch', `/api/customers/${c.id}`, { name: 'Hacked' }).expect(404);
      await asB('get', `/api/customers/${c.id}/ledger`).expect(404);
      await asB('get', `/api/customers/${c.id}/statement?from=2026-01-01&to=2026-12-31`).expect(
        404,
      );
      await asB('post', `/api/customers/${c.id}/payments`, {
        method: 'cash',
        amountPoisha: 100,
      }).expect(404);
      await asB('post', `/api/customers/${c.id}/payment-links`, { amountPoisha: 1_000 }).expect(
        404,
      );
      await asB('get', `/api/customers/${c.id}/payment-links`).expect(404);
      await f
        .sell(tokenB, f.saleBody(itemB, 1, { payment: { method: 'due' } }, { customerId: c.id }))
        .expect(404);

      const listB = customerListResponseSchema.parse(
        (await asB('get', '/api/customers?includeArchived=true').expect(200)).body,
      );
      expect(listB.items.some((x) => x.id === c.id)).toBe(false);
      const duesB = duesListResponseSchema.parse((await asB('get', '/api/dues').expect(200)).body);
      expect(duesB).toMatchObject({ total: 0, totalOutstandingPoisha: 0 });

      // A's customer is untouched.
      const mine = await request(server)
        .get(`/api/customers/${c.id}`)
        .set(...f.auth(a.accessToken))
        .expect(200);
      expect(mine.body).toMatchObject({ name: c.name, balancePoisha: 20_000 });
    });
  });
});
