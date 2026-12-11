import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  createPrismaClient,
  type PrismaClient,
  type TransactionClient,
  withDbContext,
} from '@dokanflow/db';
import {
  assertConnectedToTestDatabase,
  resolveIntegrationTestTargets,
} from '@dokanflow/db/testing';
import { LocalDiskStorage } from '@dokanflow/server';
import { pino } from 'pino';
import type { EmailMessage, Mailer } from '../src/email/mailer.js';
import { parseWorkerEnv, type WorkerEnv } from '../src/env.js';
import { createWorkerApp, type WorkerApp } from '../src/worker.js';

const rootEnvFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(rootEnvFile)) {
  process.loadEnvFile(rootEnvFile);
}
const targets = resolveIntegrationTestTargets(process.env);

/** Keeps emails instead of sending them; `fail` makes the next sends go wrong. */
export class RecordingMailer implements Mailer {
  readonly sent: EmailMessage[] = [];
  readonly failures: Error[] = [];

  send(message: EmailMessage): Promise<void> {
    const failure = this.failures.shift();
    if (failure) return Promise.reject(failure);
    this.sent.push(message);
    return Promise.resolve();
  }
}

export interface Shop {
  tenantId: string;
  branchId: string;
  ownerId: string;
  email: string;
  productId: string;
  customerId: string;
}

/**
 * A worker on the test database with its own queue prefix and storage folder, plus
 * helpers that write shop data directly (every database rule still applies).
 */
export class Harness {
  readonly mailer = new RecordingMailer();
  app!: WorkerApp;
  storage!: LocalDiskStorage;
  storageDir!: string;
  /** Shops created here; the scheduler only looks at these, not at the whole test database. */
  readonly shops: Shop[] = [];
  readonly prisma: PrismaClient;
  readonly owner: PrismaClient;
  private invoiceNo = 0;

  private constructor(readonly env: WorkerEnv) {
    this.prisma = createPrismaClient({ connectionString: targets.databaseUrl, maxConnections: 4 });
    this.owner = createPrismaClient({
      connectionString: targets.migrationDatabaseUrl,
      maxConnections: 2,
    });
  }

  static async create(
    overrides: Record<string, string> = {},
    options: { now?: () => Date; mailer?: Mailer } = {},
  ): Promise<Harness> {
    const env = parseWorkerEnv({
      JOB_BACKOFF_MS: '20',
      JOB_ATTEMPTS: '3',
      QUEUE_PREFIX: `test-${randomUUID().slice(0, 8)}`,
      WEB_PUBLIC_URL: 'https://shop.example',
      ...overrides,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: targets.databaseUrl,
      REDIS_URL: targets.redisUrl,
    });
    const harness = new Harness(env);
    await assertConnectedToTestDatabase(harness.prisma);
    harness.storageDir = await mkdtemp(join(tmpdir(), 'dokanflow-worker-'));
    harness.storage = new LocalDiskStorage(harness.storageDir);
    harness.app = await harness.newApp(options);
    return harness;
  }

  /** Another worker process's worth of state on the same queues. */
  async newApp(options: { now?: () => Date; mailer?: Mailer } = {}): Promise<WorkerApp> {
    const app = await createWorkerApp(this.env, pino({ level: 'silent' }), {
      storage: this.storage,
      mailer: options.mailer ?? this.mailer,
      ...(options.now ? { now: options.now } : {}),
    });
    const { db } = app.context;
    const allShops = db.activeShops.bind(db);
    db.activeShops = async () => {
      const mine = new Set(this.shops.map((shop) => shop.tenantId));
      return (await allShops()).filter((shop) => mine.has(shop.id));
    };
    return app;
  }

  async close(): Promise<void> {
    for (const queue of this.app.context.queues.all) await queue.obliterate({ force: true });
    await this.app.close();
    await this.prisma.$disconnect();
    await this.owner.$disconnect();
    await rm(this.storageDir, { recursive: true, force: true });
  }

  inShop<T>(shop: Shop, fn: (tx: TransactionClient) => Promise<T>): Promise<T> {
    return withDbContext(this.prisma, { tenantId: shop.tenantId, userId: shop.ownerId }, fn);
  }

  async createShop(
    name = 'Test shop',
    options: { isDemo?: boolean; timezone?: string; createdAt?: Date } = {},
  ): Promise<Shop> {
    const shop: Shop = {
      tenantId: randomUUID(),
      branchId: randomUUID(),
      ownerId: randomUUID(),
      email: `owner-${randomUUID().slice(0, 8)}@test.local`,
      productId: randomUUID(),
      customerId: randomUUID(),
    };
    await this.prisma.user.create({
      data: {
        id: shop.ownerId,
        name: `Owner of ${name}`,
        email: shop.email,
        passwordHash: 'x',
        isDemo: options.isDemo ?? false,
      },
    });
    await this.prisma.tenant.create({
      data: {
        id: shop.tenantId,
        name,
        createdAt: options.createdAt ?? new Date('2026-01-01T00:00:00Z'),
        ...(options.timezone ? { timezone: options.timezone } : {}),
      },
    });
    await this.inShop(shop, async (tx) => {
      const { tenantId } = shop;
      await tx.branch.create({
        data: { id: shop.branchId, tenantId, name: 'Main', isDefault: true },
      });
      await tx.membership.create({ data: { tenantId, userId: shop.ownerId, role: 'owner' } });
      await tx.product.create({
        data: {
          id: shop.productId,
          tenantId,
          name: 'Soap',
          sku: 'SOAP',
          unit: 'piece',
          pricePoisha: 1_000,
          costPoisha: 500,
          lowStockThreshold: 5,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
      });
      await tx.stockMovement.create({
        data: {
          tenantId,
          branchId: shop.branchId,
          productId: shop.productId,
          type: 'purchase',
          quantityDelta: 100,
          actorUserId: shop.ownerId,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
      });
      const phone = `+88017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
      await tx.customer.create({
        data: {
          id: shop.customerId,
          tenantId,
          name: 'Karim',
          phone,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
      });
    });
    this.shops.push(shop);
    return shop;
  }

  /** A one-line sale of `quantity` soaps at ৳10.00, paid in cash or put on Karim's due. */
  async createSale(
    shop: Shop,
    at: Date,
    options: { quantity?: number; method?: 'cash' | 'due' } = {},
  ): Promise<string> {
    const { quantity = 1, method = 'cash' } = options;
    const total = quantity * 1_000;
    const id = randomUUID();
    const due = method === 'due' ? total : 0;
    this.invoiceNo += 1;
    const invoiceNo = this.invoiceNo;
    await this.inShop(shop, async (tx) => {
      const { tenantId, branchId } = shop;
      const base = { tenantId, saleId: id, createdAt: at };
      await tx.sale.create({
        data: {
          id,
          tenantId,
          branchId,
          invoiceNo,
          cashierUserId: shop.ownerId,
          subtotalPoisha: total,
          lineDiscountPoisha: 0,
          saleDiscountPoisha: 0,
          taxPoisha: 0,
          totalPoisha: total,
          paidPoisha: total - due,
          duePoisha: due,
          customerId: due ? shop.customerId : null,
          createdAt: at,
        },
      });
      await tx.saleItem.create({
        data: {
          tenantId,
          saleId: id,
          lineNo: 1,
          productId: shop.productId,
          productName: 'Soap',
          productSku: 'SOAP',
          unit: 'piece',
          quantity,
          unitPricePoisha: 1_000,
          grossPoisha: total,
          lineDiscountPoisha: 0,
          saleDiscountSharePoisha: 0,
          totalPoisha: total,
          taxPoisha: 0,
        },
      });
      await tx.salePayment.create({
        data: {
          ...base,
          method,
          amountPoisha: total,
          ...(due ? {} : { tenderedPoisha: total, changePoisha: 0 }),
        },
      });
      await tx.stockMovement.create({
        data: {
          tenantId,
          branchId,
          productId: shop.productId,
          type: 'sale',
          quantityDelta: -quantity,
          referenceType: 'sale',
          referenceId: id,
          actorUserId: shop.ownerId,
          createdAt: at,
        },
      });
      if (due) {
        await tx.customerLedgerEntry.create({
          data: {
            ...base,
            customerId: shop.customerId,
            type: 'sale_due',
            amountPoisha: due,
            actorUserId: shop.ownerId,
          },
        });
      }
      await tx.invoiceCounter.upsert({
        where: { tenantId },
        create: { tenantId, lastValue: invoiceNo },
        update: { lastValue: invoiceNo },
      });
    });
    return id;
  }

  /** What POST /sales/:id/invoice-pdf leaves behind. */
  async requestPdf(shop: Shop, saleId: string, format: 'a4' | 'receipt' = 'a4') {
    const document = await this.inShop(shop, (tx) =>
      tx.document.create({
        data: {
          tenantId: shop.tenantId,
          saleId,
          format,
          variant: 'completed',
          createdByUserId: shop.ownerId,
        },
      }),
    );
    const job = { tenantId: shop.tenantId, documentId: document.id, generation: 1 };
    return { document, job };
  }

  /** Runs everything that is or becomes due, retries included, and waits for the log. */
  async settle(app: WorkerApp = this.app): Promise<void> {
    const pending = async () => {
      let total = 0;
      for (const queue of app.context.queues.all) {
        const counts = await queue.getJobCounts('active', 'waiting', 'delayed');
        total += Object.values(counts).reduce((sum, count) => sum + count, 0);
      }
      return total;
    };
    await waitFor(async () => (await pending()) === 0);
    await sleep(150);
    await waitFor(async () => (await pending()) === 0);
  }
}

export async function waitFor(check: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await sleep(25);
  }
}
