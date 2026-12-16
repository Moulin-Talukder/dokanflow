import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../infra/prisma.service.js';
import { RedisService } from '../infra/redis.service.js';
import { DEPENDENCY_TIMEOUT_MS, HealthService, READINESS_CACHE_MS } from './health.service.js';

async function createService(
  databasePing: () => Promise<void>,
  redisPing: () => Promise<void>,
): Promise<HealthService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      HealthService,
      { provide: PrismaService, useValue: { ping: databasePing } },
      { provide: RedisService, useValue: { ping: redisPing } },
    ],
  }).compile();
  return moduleRef.get(HealthService);
}

const ok = (): Promise<void> => Promise.resolve();

describe('HealthService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports ok when every dependency is up', async () => {
    const service = await createService(ok, ok);
    expect(await service.readiness()).toEqual({ status: 'ok' });
  });

  it('reports only that something is wrong, not what or why', async () => {
    const service = await createService(
      () => Promise.reject(new Error('connect ECONNREFUSED postgres://app_user:secret@db')),
      ok,
    );
    expect(await service.readiness()).toEqual({ status: 'error' });
  });

  it('reports an error when a dependency does not answer in time', async () => {
    const service = await createService(ok, () => new Promise<void>(() => undefined));
    const pending = service.readiness();
    await vi.advanceTimersByTimeAsync(DEPENDENCY_TIMEOUT_MS + 1);
    expect(await pending).toEqual({ status: 'error' });
  });

  it('answers a burst of calls with one check, and checks again later', async () => {
    const ping = vi.fn(ok);
    const service = await createService(ping, ok);
    await Promise.all(Array.from({ length: 20 }, () => service.readiness()));
    expect(ping).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(READINESS_CACHE_MS);
    await service.readiness();
    expect(ping).toHaveBeenCalledTimes(2);
  });
});
