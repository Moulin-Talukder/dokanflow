import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  calculateSale,
  type Customer,
  customerSchema,
  type Product,
  productSchema,
} from '@dokanflow/shared';
import request from 'supertest';
import { login, toSession, uniqueEmail, uniquePhone } from './helpers.js';

/** Shared shop fixtures for the Phase 5 integration tests. */
export function fixtures(server: Server) {
  const auth = (token: string): [string, string] => ['authorization', `Bearer ${token}`];

  async function product(token: string, stock: number, pricePoisha = 10_000): Promise<Product> {
    const created = productSchema.parse(
      (
        await request(server)
          .post('/api/products')
          .set(...auth(token))
          .send({
            name: `Item ${randomUUID().slice(0, 6)}`,
            sku: `SKU-${randomUUID().slice(0, 8).toUpperCase()}`,
            unit: 'piece',
            pricePoisha,
            costPoisha: 1000,
          })
          .expect(201)
      ).body,
    );
    if (stock > 0) {
      await request(server)
        .post(`/api/products/${created.id}/stock/in`)
        .set(...auth(token))
        .set('idempotency-key', randomUUID())
        .send({ quantity: stock })
        .expect(201);
    }
    return created;
  }

  async function customer(
    token: string,
    overrides: Record<string, unknown> = {},
  ): Promise<Customer> {
    const res = await request(server)
      .post('/api/customers')
      .set(...auth(token))
      .send({ name: `Customer ${randomUUID().slice(0, 6)}`, phone: uniquePhone(), ...overrides })
      .expect(201);
    return customerSchema.parse(res.body);
  }

  /** The total the POS would show for `quantity` of `item`. */
  function totalOf(item: Product, quantity: number): number {
    const calc = calculateSale(
      [
        {
          unit: item.unit,
          quantity,
          unitPricePoisha: item.pricePoisha,
          vatRateBp: item.vatRateBp,
          discount: null,
        },
      ],
      null,
    );
    if (!calc.ok) throw new Error(calc.error.kind);
    return calc.totals.totalPoisha;
  }

  /** A sale body for `quantity` of `item`, paid as given. */
  function saleBody(
    item: Product,
    quantity: number,
    payment: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) {
    return {
      lines: [{ productId: item.id, quantity, discount: null }],
      saleDiscount: null,
      ...payment,
      expectedTotalPoisha: totalOf(item, quantity),
      ...extra,
    };
  }

  function sell(token: string, body: unknown, key: string = randomUUID()) {
    return request(server)
      .post('/api/sales')
      .set(...auth(token))
      .set('idempotency-key', key)
      .send(body as object);
  }

  async function balanceOf(token: string, customerId: string): Promise<number> {
    const res = await request(server)
      .get(`/api/customers/${customerId}`)
      .set(...auth(token))
      .expect(200);
    return customerSchema.parse(res.body).balancePoisha;
  }

  async function staffToken(ownerToken: string, role: 'manager' | 'cashier'): Promise<string> {
    const temporaryPassword = `temp-${randomUUID()}`;
    const identifier = role === 'manager' ? uniqueEmail('due-manager') : uniquePhone();
    await request(server)
      .post('/api/staff')
      .set(...auth(ownerToken))
      .send(
        role === 'manager'
          ? { role, name: 'Manager', email: identifier, temporaryPassword }
          : { role, name: 'Cashier', phone: identifier, temporaryPassword },
      )
      .expect(201);
    const first = await login(server, identifier, temporaryPassword);
    const changed = await request(server)
      .post('/api/auth/change-password')
      .set(...auth(first.accessToken))
      .send({ currentPassword: temporaryPassword, newPassword: `own-${randomUUID()}` })
      .expect(200);
    return toSession(changed).accessToken;
  }

  /** Puts `due` poisha on the customer's account with an all-due sale. */
  async function chargeDue(token: string, customerId: string, item: Product, quantity: number) {
    const res = await sell(
      token,
      saleBody(item, quantity, { payment: { method: 'due' } }, { customerId }),
    ).expect(201);
    return res.body as { id: string; duePoisha: number };
  }

  return { auth, product, customer, totalOf, saleBody, sell, balanceOf, staffToken, chargeDue };
}
