import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export { Prisma, PrismaClient } from './generated/prisma/client.js';
export type {
  AuthSession,
  Branch,
  Category,
  Customer,
  CustomerBalance,
  CustomerLedgerEntry,
  DailyReport,
  DemoSnapshot,
  Document,
  DuePayment,
  EmailDelivery,
  FailedJob,
  PaymentCallback,
  PaymentIntent,
  Membership,
  Product,
  IdempotencyKey,
  InvoiceCounter,
  RefreshToken,
  ReportSettings,
  Sale,
  SaleItem,
  SalePayment,
  StockLevel,
  StockMovement,
  Tenant,
  User,
} from './generated/prisma/client.js';
export {
  DiscountType,
  DocumentFormat,
  DuePaymentMethod,
  EmailDeliveryStatus,
  JobResultStatus,
  LedgerEntryType,
  MembershipRole,
  PaymentIntentStatus,
  PaymentMethod,
  ProductUnit,
  SaleStatus,
  StockMovementType,
  TenantStatus,
  UserStatus,
} from './generated/prisma/enums.js';
export {
  InvalidDbContextError,
  withDbContext,
  type DbContext,
  type TransactionClient,
  type WithDbContextOptions,
} from './context.js';

export interface CreatePrismaClientOptions {
  /** Postgres connection string. Runtime services must connect as app_user, not the schema owner. */
  connectionString: string;
  /** Maximum connections in this process's pool. */
  maxConnections?: number;
  /** Fail a connection attempt after this many milliseconds. node-postgres defaults to never. */
  connectionTimeoutMs?: number;
  /** Shown in pg_stat_activity, which helps when debugging locks and slow queries. */
  applicationName?: string;
}

/**
 * Creates a Prisma client backed by the node-postgres driver adapter.
 * Callers own the client's lifecycle and must call `$disconnect()` on shutdown.
 */
export function createPrismaClient(options: CreatePrismaClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 10_000,
    // Reconnecting costs several round trips to a database in another region.
    idleTimeoutMillis: 60_000,
    application_name: options.applicationName ?? 'dokanflow',
  });
  return new PrismaClient({
    adapter,
    // Above Prisma's defaults (2 s and 5 s): a hosted database that sleeps when idle needs
    // a moment to wake, and every query in a transaction crosses the network.
    transactionOptions: { maxWait: 10_000, timeout: 15_000 },
  });
}

/**
 * Refuses a runtime role that could bypass Row Level Security. Connecting as a
 * superuser or with BYPASSRLS would silently disable tenant isolation, so the API and
 * the worker both call this before doing anything else. Returns the role name.
 */
export async function assertRlsEnforced(client: PrismaClient): Promise<string> {
  let row: { role: string; rolsuper: boolean; rolbypassrls: boolean } | undefined;
  try {
    [row] = await client.$queryRaw<{ role: string; rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT current_user AS role, rolsuper, rolbypassrls
      FROM pg_roles WHERE rolname = current_user`;
  } catch (error) {
    throw new Error(
      'Could not connect to Postgres using DATABASE_URL. Is it running and migrated? ' +
        '(Locally: pnpm infra:up && pnpm db:deploy)',
      { cause: error },
    );
  }
  if (!row) {
    throw new Error('Could not read the database role of the runtime connection');
  }
  if (row.rolsuper || row.rolbypassrls) {
    throw new Error(
      `DATABASE_URL connects as "${row.role}", which bypasses Row Level Security. ` +
        'Use the app_user role (see infra/postgres/bootstrap.sql).',
    );
  }
  return row.role;
}
