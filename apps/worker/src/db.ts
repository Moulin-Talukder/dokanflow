import {
  assertRlsEnforced,
  createPrismaClient,
  type PrismaClient,
  type TransactionClient,
  withDbContext,
} from '@dokanflow/db';

export interface Shop {
  id: string;
  timeZone: string;
  createdAt: Date;
}

/**
 * The worker's only way to the database. The client itself is private, so a job cannot
 * query a shop's tables without naming the shop: `forShop` sets the RLS context exactly
 * as the API does, and Postgres hides every other shop's rows.
 */
export class WorkerDb {
  private readonly client: PrismaClient;

  constructor(connectionString: string) {
    this.client = createPrismaClient({ connectionString, applicationName: 'dokanflow-worker' });
  }

  /** Refuses to start with a role that could bypass Row Level Security. */
  async connect(): Promise<string> {
    return assertRlsEnforced(this.client);
  }

  /** One transaction in the shop's RLS context. */
  forShop<T>(
    tenantId: string,
    fn: (tx: TransactionClient) => Promise<T>,
    options: { timeout?: number } = {},
  ): Promise<T> {
    return withDbContext(this.client, { tenantId, userId: null }, fn, {
      timeout: options.timeout ?? 30_000,
    });
  }

  /** One transaction with no shop: every tenant table looks empty, except system rows. */
  withoutShop<T>(fn: (tx: TransactionClient) => Promise<T>): Promise<T> {
    return withDbContext(this.client, { tenantId: null, userId: null }, fn);
  }

  /** `tenants` is a global table (no RLS); only ids and clock settings are read here. */
  async activeShops(): Promise<Shop[]> {
    const rows = await this.client.tenant.findMany({
      where: { status: 'active' },
      select: { id: true, timezone: true, createdAt: true },
      orderBy: { id: 'asc' },
    });
    return rows.map((t) => ({ id: t.id, timeZone: t.timezone, createdAt: t.createdAt }));
  }

  /** Shops owned by a demo account, found through that user's own memberships. */
  async demoShopIds(): Promise<string[]> {
    const users = await this.client.user.findMany({
      where: { isDemo: true },
      select: { id: true },
    });
    const ids: string[] = [];
    for (const user of users) {
      const memberships = await withDbContext(
        this.client,
        { tenantId: null, userId: user.id },
        (tx) =>
          tx.membership.findMany({
            where: { userId: user.id, role: 'owner' },
            select: { tenantId: true },
            orderBy: { createdAt: 'asc' },
          }),
      );
      ids.push(...memberships.map((m) => m.tenantId));
    }
    return ids;
  }

  async close(): Promise<void> {
    await this.client.$disconnect();
  }
}
