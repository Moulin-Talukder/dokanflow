import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { createPrismaClient, withDbContext } from '@dokanflow/db';
import { resolveIntegrationTestTargets } from '@dokanflow/db/testing';
import { restoreDemoShop } from '@dokanflow/server';
import { apiErrorSchema, DEMO_ACCOUNT, sessionSchema } from '@dokanflow/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service.js';
import { CategoriesService } from '../src/catalog/categories.service.js';
import { ProductsService } from '../src/catalog/products.service.js';
import { CustomersService } from '../src/customers/customers.service.js';
import { DemoSeeder } from '../src/demo/demo-seeder.js';
import { PrismaService } from '../src/infra/prisma.service.js';
import { StockService } from '../src/inventory/stock.service.js';
import { SalesService } from '../src/sales/sales.service.js';
import { StaffService } from '../src/staff/staff.service.js';
import { TenantsService } from '../src/tenants/tenants.service.js';
import {
  CSRF,
  createTestApp,
  login,
  registerOwner,
  resetRateLimits,
  type TestApp,
  uniquePhone,
} from './helpers.js';

/** The public demo account: what it may not do, and the seed that builds it. */
describe('demo account (integration)', () => {
  let testApp: TestApp;
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;

  beforeAll(async () => {
    testApp = await createTestApp();
    ({ app, server } = testApp);
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetRateLimits(testApp);
  });

  afterAll(async () => {
    await app.close();
  });

  const bearer = (token: string): [string, string] => ['authorization', `Bearer ${token}`];

  /** A fresh owner turned into a demo account (the seed sets the same flag). */
  async function demoOwner() {
    const owner = await registerOwner(server, 'demo');
    // Only the schema owner can set the flag, as the seed does.
    const admin = createPrismaClient({
      connectionString: resolveIntegrationTestTargets(process.env).migrationDatabaseUrl,
      maxConnections: 1,
    });
    await admin.user.update({
      where: { id: owner.body.session.user.id },
      data: { isDemo: true },
    });
    await admin.$disconnect();
    return owner;
  }

  function expectDemoRestricted(res: request.Response): void {
    expect(res.status).toBe(403);
    expect(apiErrorSchema.parse(res.body).error.code).toBe('DEMO_ACCOUNT_RESTRICTED');
  }

  it('reports the demo flag in the session', async () => {
    const owner = await demoOwner();
    const me = await request(server)
      .get('/api/auth/me')
      .set(...bearer(owner.accessToken))
      .expect(200);
    expect(sessionSchema.parse(me.body).user.isDemo).toBe(true);
  });

  it('cannot change its password, and the old password keeps working', async () => {
    const owner = await demoOwner();
    expectDemoRestricted(
      await request(server)
        .post('/api/auth/change-password')
        .set(...bearer(owner.accessToken))
        .send({ currentPassword: owner.password, newPassword: `new-${randomUUID()}` }),
    );
    await login(server, owner.email, owner.password);
  });

  it('cannot create staff or reset staff passwords', async () => {
    const owner = await demoOwner();
    expectDemoRestricted(
      await request(server)
        .post('/api/staff')
        .set(...bearer(owner.accessToken))
        .send({
          role: 'cashier',
          name: 'Cashier',
          phone: uniquePhone(),
          temporaryPassword: `temp-${randomUUID()}`,
        }),
    );
    const context = {
      tenantId: owner.body.session.tenant.id,
      userId: owner.body.session.user.id,
    };
    const staff = await withDbContext(prisma.client, context, (tx) =>
      tx.membership.count({ where: { tenantId: context.tenantId } }),
    );
    expect(staff).toBe(1);

    expectDemoRestricted(
      await request(server)
        .post(`/api/staff/${randomUUID()}/reset-password`)
        .set(...bearer(owner.accessToken))
        .send({ temporaryPassword: `temp-${randomUUID()}` }),
    );
  });

  it('cannot create more shops', async () => {
    const owner = await demoOwner();
    expectDemoRestricted(
      await request(server)
        .post('/api/tenants')
        .set(...bearer(owner.accessToken))
        .send({ businessName: 'Another shop' }),
    );
  });

  it('can still run the shop (create products and sell)', async () => {
    const owner = await demoOwner();
    await request(server)
      .post('/api/products')
      .set(...bearer(owner.accessToken))
      .send({
        name: 'Demo item',
        sku: `DEMO-${randomUUID().slice(0, 8).toUpperCase()}`,
        unit: 'piece',
        pricePoisha: 5000,
        costPoisha: 4000,
      })
      .expect(201);
  });

  it('does not restrict ordinary owners', async () => {
    const owner = await registerOwner(server, 'not-demo');
    await request(server)
      .post('/api/tenants')
      .set(...bearer(owner.accessToken))
      .send({ businessName: 'Second shop' })
      .expect(201);
    await request(server)
      .post('/api/auth/change-password')
      .set(CSRF)
      .set(...bearer(owner.accessToken))
      .send({ currentPassword: owner.password, newPassword: `new-${randomUUID()}` })
      .expect(200);
  });

  it(
    'the seed builds a consistent 30-day shop through the real services',
    { timeout: 180_000 },
    async () => {
      const targets = resolveIntegrationTestTargets(process.env);
      const owner = createPrismaClient({
        connectionString: targets.migrationDatabaseUrl,
        maxConnections: 2,
      });
      try {
        const seeder = new DemoSeeder(
          {
            prisma,
            auth: app.get(AuthService),
            tenants: app.get(TenantsService),
            staff: app.get(StaffService),
            categories: app.get(CategoriesService),
            products: app.get(ProductsService),
            stock: app.get(StockService),
            customers: app.get(CustomersService),
            sales: app.get(SalesService),
          },
          owner,
        );
        // The test database is kept between runs, so the account may already exist.
        expect(['created', 'refreshed', 'exists']).toContain(await seeder.run());
        expect(await seeder.run()).toBe('exists');

        // A refresh rebuilds the data in place and keeps people signed in.
        const before = await login(server, DEMO_ACCOUNT.email, DEMO_ACCOUNT.password);
        expect(await seeder.run({ refresh: true })).toBe('refreshed');
        await request(server)
          .get('/api/products')
          .set(...bearer(before.accessToken))
          .expect(200);

        const session = await login(server, DEMO_ACCOUNT.email, DEMO_ACCOUNT.password);
        expect(session.body.session.user.isDemo).toBe(true);
        expect(session.body.session.memberships).toHaveLength(2);
        const tenantId = session.body.session.tenant.id;
        const userId = session.body.session.user.id;

        // The worker's reset, with its privileges (app_user), on the full seeded data.
        const salesBefore = await withDbContext(owner, { tenantId, userId }, (tx) =>
          tx.sale.count(),
        );
        await withDbContext(
          prisma.client,
          { tenantId, userId },
          (tx) => restoreDemoShop(tx, tenantId, new Date()),
          { timeout: 60_000 },
        );
        expect(await withDbContext(owner, { tenantId, userId }, (tx) => tx.sale.count())).toBe(
          salesBefore,
        );

        const checks = await withDbContext(owner, { tenantId, userId }, async (tx) => {
          const stock = await tx.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM stock_levels l
            WHERE l.quantity <> (SELECT coalesce(sum(m.quantity_delta), 0) FROM stock_movements m
              WHERE m.tenant_id = l.tenant_id AND m.branch_id = l.branch_id AND m.product_id = l.product_id)`;
          const balances = await tx.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM customer_balances b
            WHERE b.balance_poisha <> (SELECT coalesce(sum(e.amount_poisha), 0)
              FROM customer_ledger_entries e WHERE e.customer_id = b.customer_id)`;
          const days = await tx.$queryRaw<{ n: bigint }[]>`
            SELECT count(DISTINCT (created_at AT TIME ZONE 'Asia/Dhaka')::date) AS n FROM sales`;
          const owing = await tx.customerBalance.count({ where: { balancePoisha: { gt: 0 } } });
          const reports = await tx.dailyReport.count({ where: { status: 'ready' } });
          const snapshots = await tx.demoSnapshot.count();
          const future = await tx.sale.count({ where: { createdAt: { gt: new Date() } } });
          return {
            stockMismatches: Number(stock[0]?.n),
            balanceMismatches: Number(balances[0]?.n),
            saleDays: Number(days[0]?.n),
            owing,
            reports,
            snapshots,
            future,
          };
        });
        expect(checks).toEqual({
          stockMismatches: 0,
          balanceMismatches: 0,
          saleDays: 30,
          owing: expect.any(Number) as number,
          reports: 7,
          snapshots: 1,
          future: 0,
        });
        expect(checks.owing).toBeGreaterThanOrEqual(3);
      } finally {
        await owner.$disconnect();
      }
    },
  );
});
