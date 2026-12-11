/**
 * Creates the public demo shop: `pnpm demo:seed` (after `pnpm db:deploy`).
 *
 * Runs the API's own services in a Nest application context, so the demo data goes
 * through the same validation, locks and database triggers as real requests. It
 * needs MIGRATION_DATABASE_URL as well, only to move timestamps into the past and
 * save the snapshot the worker resets to. Safe to re-run: it stops if the demo shop is
 * complete. `pnpm demo:seed --refresh` rebuilds the shop's data and its snapshot.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createPrismaClient } from '@dokanflow/db';
import { DEMO_ACCOUNT } from '@dokanflow/shared';
import { z } from 'zod';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { assertArgon2Available } from '../auth/password-hasher.js';
import { CategoriesService } from '../catalog/categories.service.js';
import { ProductsService } from '../catalog/products.service.js';
import { EnvValidationError, parseApiEnv } from '../config/env.js';
import { loadRootEnvFile } from '../config/load-env-file.js';
import { CustomersService } from '../customers/customers.service.js';
import { PrismaService } from '../infra/prisma.service.js';
import { StockService } from '../inventory/stock.service.js';
import { SalesService } from '../sales/sales.service.js';
import { StaffService } from '../staff/staff.service.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { DemoSeeder } from './demo-seeder.js';

const seedEnvSchema = z.object({
  /** The schema owner, used only for timestamps and the demo flag. */
  MIGRATION_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

async function main(): Promise<void> {
  assertArgon2Available();
  loadRootEnvFile();
  const env = parseApiEnv({ ...process.env, LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn' });
  const { MIGRATION_DATABASE_URL } = seedEnvSchema.parse(process.env);

  const app = await NestFactory.createApplicationContext(AppModule.forRoot(env), {
    logger: ['error', 'warn', 'log'],
  });
  const owner = createPrismaClient({
    connectionString: MIGRATION_DATABASE_URL,
    maxConnections: 2,
    applicationName: 'dokanflow-demo-seed',
  });
  try {
    const seeder = new DemoSeeder(
      {
        prisma: app.get(PrismaService),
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
    const result = await seeder.run({ refresh: process.argv.includes('--refresh') });
    console.log(
      result !== 'exists'
        ? `Demo shop ready. Log in as ${DEMO_ACCOUNT.email} / ${DEMO_ACCOUNT.password}`
        : `The demo shop is already there; nothing to do (--refresh rebuilds it).`,
    );
  } finally {
    await owner.$disconnect();
    await app.close();
  }
}

main().catch((error: unknown) => {
  if (error instanceof EnvValidationError) {
    console.error(error.message);
  } else {
    console.error(error);
  }
  process.exit(1);
});
