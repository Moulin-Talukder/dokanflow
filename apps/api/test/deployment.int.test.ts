import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/infra/prisma.service.js';
import { RATE_LIMIT_POLICIES } from '../src/rate-limit/rate-limit.policies.js';
import { createTestApp, registerOwner, resetRateLimits, type TestApp } from './helpers.js';

/** The settings of a public installation: behind one proxy, no Swagger, no payments. */
describe('public deployment settings (integration)', () => {
  let testApp: TestApp;
  let server: Server;

  beforeAll(async () => {
    testApp = await createTestApp({
      TRUSTED_PROXY_HOPS: '1',
      API_DOCS_ENABLED: 'false',
      PAYMENT_PROVIDER: 'disabled',
      RATE_LIMIT_SCALE: '1',
    });
    server = testApp.server;
  });
  beforeEach(async () => {
    await resetRateLimits(testApp);
  });
  afterAll(async () => {
    await testApp.app.close();
  });

  /** Each with its own tran id, so only the per-IP limit can stop them. */
  const hit = (forwardedFor: string) =>
    request(server)
      .get(`/api/payments/intents/DF${randomBytes(16).toString('hex')}`)
      .set('x-forwarded-for', forwardedFor);

  it('counts by the address the proxy added, whatever the client claims', async () => {
    const { perIp } = RATE_LIMIT_POLICIES.paymentPublic;
    for (let i = 0; i < perIp; i++) {
      // The client invents a new address each time; the proxy appends the real one.
      await hit(`10.0.${String(i)}.1, 203.0.113.7`).expect(404);
    }
    await hit('10.9.9.9, 203.0.113.7').expect(429);
    // Another visitor has their own limit, even if they claim to be the first one.
    await hit('203.0.113.7, 198.51.100.20').expect(404);
  });

  it('stores the real address with the session', async () => {
    const owner = await registerOwner(server, 'proxied');
    const res = await request(server)
      .post('/api/auth/login')
      .set({ 'x-dokanflow-csrf': '1', 'x-forwarded-for': '1.2.3.4, 203.0.113.8' })
      .send({ identifier: owner.email, password: owner.password })
      .expect(200);
    expect(res.status).toBe(200);
    const tokens = await testApp.app.get(PrismaService).client.refreshToken.findMany({
      where: { userId: owner.body.session.user.id },
      select: { ip: true },
    });
    expect(tokens.map((t) => t.ip)).toContain('203.0.113.8');
    expect(tokens.map((t) => t.ip)).not.toContain('1.2.3.4');
  });

  it('does not serve Swagger, and locks the content policy down', async () => {
    await request(server).get('/api/docs').expect(404);
    await request(server).get('/api/docs-json').expect(404);
    const res = await request(server).get('/api/health/live').expect(200);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000');
  });

  it('offers no online payments and ignores callbacks', async () => {
    const owner = await registerOwner(server, 'no-payments');
    const auth = { authorization: `Bearer ${owner.accessToken}` };
    const customer = await request(server)
      .post('/api/customers')
      .set(auth)
      .send({ name: 'Karim', phone: '01712345678' })
      .expect(201);
    const { id } = customer.body as { id: string };
    const links = await request(server).get(`/api/customers/${id}/payment-links`).set(auth);
    expect(links.body).toEqual({ items: [], available: false });
    await request(server)
      .post(`/api/customers/${id}/payment-links`)
      .set(auth)
      .send({ amountPoisha: 5_000 })
      .expect(503);
    await request(server).post('/api/payments/mock/x/complete').send({ outcome: 'success' });
    await request(server).post('/api/payments/disabled/ipn').send({}).expect(404);
  });
});
