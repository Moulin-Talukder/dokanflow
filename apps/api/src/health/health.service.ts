import { Injectable, Logger } from '@nestjs/common';
import type { ReadinessResponse } from '@dokanflow/shared';
import { PrismaService } from '../infra/prisma.service.js';
import { RedisService } from '../infra/redis.service.js';

/** Long enough for a hosted database to wake from sleep. */
export const DEPENDENCY_TIMEOUT_MS = 8_000;
/** The endpoint is public, so a flood of calls must not become a flood of queries. */
export const READINESS_CACHE_MS = 10_000;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);
  private last: { at: number; result: Promise<ReadinessResponse> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** Whether the API can do its work. Which dependency failed, and why, is only logged. */
  readiness(): Promise<ReadinessResponse> {
    const now = Date.now();
    if (!this.last || now - this.last.at >= READINESS_CACHE_MS) {
      this.last = { at: now, result: this.check() };
    }
    return this.last.result;
  }

  private async check(): Promise<ReadinessResponse> {
    const up = await Promise.all([
      this.isUp('database', () => this.prisma.ping()),
      this.isUp('redis', () => this.redis.ping()),
    ]);
    return { status: up.every(Boolean) ? 'ok' : 'error' };
  }

  private async isUp(name: string, probe: () => Promise<void>): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        probe(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('timeout'));
          }, DEPENDENCY_TIMEOUT_MS);
        }),
      ]);
      return true;
    } catch (error) {
      this.logger.warn({ err: error }, `Health check failed: ${name}`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
