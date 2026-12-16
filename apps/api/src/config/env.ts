import { z } from 'zod';
import { weakSecretReason } from './secret-strength.js';

const originSchema = z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin);

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

const apiEnvObjectSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  /** Comma-separated list of allowed browser origins. Empty means no cross-origin access. */
  API_CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    )
    .pipe(z.array(originSchema)),
  /**
   * How many reverse proxies in front of the API append to X-Forwarded-For. The client IP
   * (rate limits, sessions) is then the entry the outermost of them added. Headers are
   * ignored at 0. Too high a number lets clients fake their address; too low gives every
   * client the proxy's. Behind Apache with Passenger: 1.
   */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  /** Serve Swagger at /api/docs. Off by default in production. */
  API_DOCS_ENABLED: booleanString.optional(),
  /** Connections in the database pool. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  /** Runtime connection. Must use the app_user role, never the schema owner. */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),

  /** HMAC key for access tokens (HS256). At least 32 characters of random data. */
  JWT_ACCESS_SECRET: z.string().min(32, 'Must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  /** Idle lifetime of a refresh token. Each rotation issues a new one, capped by the session. */
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  /** Absolute lifetime of a login session. Rotation never extends it. */
  SESSION_MAX_AGE_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /** Argon2 hashes allowed to run at once (~19 MiB each). */
  PASSWORD_HASH_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  /** Password operations allowed to wait for a slot; beyond this, 503. */
  PASSWORD_HASH_QUEUE: z.coerce.number().int().min(0).max(10_000).default(32),
  /** Multiplies every rate limit (tests use a large value). 1 in production. */
  RATE_LIMIT_SCALE: z.coerce.number().int().min(1).max(100_000).default(1),
  /** Prefix for rate-limit keys in Redis (tests use a unique one per run). */
  RATE_LIMIT_KEY_PREFIX: z
    .string()
    .regex(/^[a-z0-9:_-]{1,40}$/)
    .default('rl'),
  /** Defaults to true in production and false elsewhere (http://localhost). */
  AUTH_COOKIE_SECURE: booleanString.optional(),
  /**
   * strict: web and API on the same site (e.g. app.example.com + api.example.com,
   * or localhost:3000 + localhost:4000). none: different sites; requires Secure.
   */
  AUTH_COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  /** Optional cookie Domain. Leave unset to scope the cookie to the API host only. */
  AUTH_COOKIE_DOMAIN: z.string().trim().min(1).optional(),

  /**
   * Online payment provider. `mock` simulates a gateway locally (refused in
   * production); `disabled` turns online payments off; `sslcommerz` uses the SSLCommerz sandbox (the provider has no
   * live mode in this codebase).
   */
  PAYMENT_PROVIDER: z.enum(['mock', 'sslcommerz', 'disabled']).default('mock'),
  /** SSLCommerz sandbox store credentials. Required when PAYMENT_PROVIDER=sslcommerz. */
  SSLCOMMERZ_STORE_ID: z.string().trim().min(1).optional(),
  SSLCOMMERZ_STORE_PASSWORD: z.string().trim().min(1).optional(),
  /**
   * Public origin of this API, used for the provider's IPN and browser return URLs.
   * The IPN only works if the provider can reach this address.
   */
  API_PUBLIC_URL: originSchema.default('http://localhost:4000'),
  /** Background jobs: the worker must use the same prefix and retry settings. */
  QUEUE_PREFIX: z
    .string()
    .regex(/^[a-z0-9_-]{1,40}$/)
    .default('dokanflow'),
  JOB_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  JOB_BACKOFF_MS: z.coerce.number().int().min(10).max(3_600_000).default(5_000),
  /** Files the worker makes. A relative path starts at the repo root. */
  STORAGE_DIR: z.string().trim().min(1).default('var/storage'),
  /** Public origin of the web app, where payers land after paying. */
  WEB_PUBLIC_URL: originSchema.default('http://localhost:3000'),
});

/** Insecure combinations are rejected at boot rather than discovered in a browser. */
export const apiEnvSchema = apiEnvObjectSchema
  .transform((env) => ({
    ...env,
    AUTH_COOKIE_SECURE: env.AUTH_COOKIE_SECURE ?? env.NODE_ENV === 'production',
    API_DOCS_ENABLED: env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production',
  }))
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      const reason = weakSecretReason(env.JWT_ACCESS_SECRET);
      if (reason) {
        ctx.addIssue({ code: 'custom', path: ['JWT_ACCESS_SECRET'], message: reason });
      }
      if (env.RATE_LIMIT_SCALE !== 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['RATE_LIMIT_SCALE'],
          message: 'Must be 1 in production',
        });
      }
    }
    if (env.NODE_ENV === 'production' && !env.AUTH_COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_COOKIE_SECURE'],
        message: 'Must be true in production',
      });
    }
    if (env.AUTH_COOKIE_SAMESITE === 'none' && !env.AUTH_COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_COOKIE_SAMESITE'],
        message: 'SameSite=None requires AUTH_COOKIE_SECURE=true',
      });
    }
    if (env.NODE_ENV === 'production' && env.PAYMENT_PROVIDER === 'mock') {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_PROVIDER'],
        message: 'The mock payment provider cannot be used in production',
      });
    }
    if (env.PAYMENT_PROVIDER === 'sslcommerz') {
      for (const key of ['SSLCOMMERZ_STORE_ID', 'SSLCOMMERZ_STORE_PASSWORD'] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'Required when PAYMENT_PROVIDER=sslcommerz',
          });
        }
      }
    }
    if (env.NODE_ENV === 'production' && env.API_CORS_ORIGINS.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['API_CORS_ORIGINS'],
        message: 'Must list the web app origin in production (needed for CSRF checks)',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      env.API_CORS_ORIGINS.some((origin) => !origin.startsWith('https://'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['API_CORS_ORIGINS'],
        message: 'Must be https in production',
      });
    }
  });

export type ApiEnv = z.output<typeof apiEnvSchema>;

export class EnvValidationError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Validates environment variables at boot. Error messages name the variable and the
 * problem but never echo values, which may be secrets.
 */
export function parseApiEnv(source: NodeJS.ProcessEnv): ApiEnv {
  const result = apiEnvSchema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}
