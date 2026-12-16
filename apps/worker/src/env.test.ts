import { describe, expect, it } from 'vitest';
import { parseWorkerEnv } from './env.js';

const base = {
  REDIS_URL: 'redis://localhost:6379',
  DATABASE_URL: 'postgresql://app_user:pw@localhost:5432/dokanflow',
};

describe('parseWorkerEnv', () => {
  it('applies defaults that work with docker compose', () => {
    expect(parseWorkerEnv(base)).toMatchObject({
      NODE_ENV: 'development',
      WORKER_CONCURRENCY: 5,
      QUEUE_PREFIX: 'dokanflow',
      JOB_ATTEMPTS: 5,
      SMTP_HOST: 'localhost',
      SMTP_PORT: 1025,
      SMTP_SECURE: false,
      // Resetting a shop is never the default.
      DEMO_ENABLED: false,
      DEMO_RESET_HOURS: 6,
    });
  });

  it('accepts TLS redis URLs and coerces numbers', () => {
    const env = parseWorkerEnv({
      ...base,
      REDIS_URL: 'rediss://cache:6380',
      WORKER_CONCURRENCY: '10',
    });
    expect(env.WORKER_CONCURRENCY).toBe(10);
  });

  it('rejects missing or wrong connection URLs, without echoing them', () => {
    expect(() => parseWorkerEnv({})).toThrow(/DATABASE_URL[\s\S]*REDIS_URL/);
    expect(() => parseWorkerEnv({ ...base, REDIS_URL: 'http://secret-host' })).toThrow(
      /^(?![\s\S]*secret-host)[\s\S]*REDIS_URL/,
    );
  });

  it('rejects out-of-range numbers', () => {
    expect(() => parseWorkerEnv({ ...base, WORKER_CONCURRENCY: '0' })).toThrow(
      /WORKER_CONCURRENCY/,
    );
    expect(() => parseWorkerEnv({ ...base, DEMO_RESET_HOURS: '0' })).toThrow(/DEMO_RESET_HOURS/);
  });

  it('turns email off by default in production only', () => {
    expect(parseWorkerEnv(base).EMAIL_ENABLED).toBe(true);
    // No mail settings are needed while email is off.
    expect(parseWorkerEnv({ ...base, NODE_ENV: 'production' }).EMAIL_ENABLED).toBe(false);
  });

  it('needs a real mail server and sender to send email in production', () => {
    const production = { ...base, NODE_ENV: 'production', EMAIL_ENABLED: 'true' };
    expect(() => parseWorkerEnv(production)).toThrow(/SMTP_HOST[\s\S]*EMAIL_FROM/);
    expect(() =>
      parseWorkerEnv({
        ...production,
        SMTP_HOST: 'smtp.example.com',
        EMAIL_FROM: 'DokanFlow <reports@example.com>',
      }),
    ).not.toThrow();
  });

  it('treats empty SMTP settings as unset, and a user without a password as an error', () => {
    expect(parseWorkerEnv({ ...base, SMTP_HOST: '', SMTP_USER: '' }).SMTP_USER).toBeUndefined();
    expect(() => parseWorkerEnv({ ...base, SMTP_USER: 'me' })).toThrow(/SMTP_PASSWORD/);
  });
});
