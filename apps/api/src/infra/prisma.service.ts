import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { assertRlsEnforced, createPrismaClient, type PrismaClient } from '@dokanflow/db';
import { APP_CONFIG } from '../config/config.module.js';
import type { ApiEnv } from '../config/env.js';

/**
 * Owns the API's Prisma client. Tenant-scoped query helpers (RLS context) are
 * added in Phase 2. Feature code must go through them, not `client` directly.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  readonly client: PrismaClient;

  constructor(@Inject(APP_CONFIG) config: ApiEnv) {
    this.client = createPrismaClient({
      connectionString: config.DATABASE_URL,
      applicationName: 'dokanflow-api',
      maxConnections: config.DATABASE_POOL_MAX,
    });
  }

  /**
   * Refuses to start if the runtime role could bypass Row Level Security.
   * Connecting as a superuser or the schema owner would silently disable tenant isolation.
   */
  async onModuleInit(): Promise<void> {
    const role = await assertRlsEnforced(this.client);
    this.logger.log(`Connected to Postgres as ${role}`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }

  async ping(): Promise<void> {
    await this.client.$queryRaw`SELECT 1`;
  }
}
