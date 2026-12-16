import { z } from 'zod';

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');
/** `NAME=` in .env means "not set". */
const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === '' ? undefined : value))
  .optional();

const workerEnvObjectSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Runtime connection (role app_user), as in the API. Never the schema owner. */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Connections in the database pool. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  /** Prefix of the queues' Redis keys. The API must use the same one. */
  QUEUE_PREFIX: z
    .string()
    .regex(/^[a-z0-9_-]{1,40}$/)
    .default('dokanflow'),
  /** Tries per job, including the first; the delay doubles after each. */
  JOB_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  JOB_BACKOFF_MS: z.coerce.number().int().min(10).max(3_600_000).default(5_000),
  /** How often the long-running worker looks for due work. */
  SCHEDULER_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
  /** The one-shot command stops taking jobs after this long and lets running ones finish. */
  RUN_ONCE_MAX_SECONDS: z.coerce.number().int().min(5).max(3600).default(240),
  /** Generated files. A relative path starts at the repo root. The API must see it too. */
  STORAGE_DIR: z.string().trim().min(1).default('var/storage'),

  /**
   * Outgoing email. Off by default in production until email addresses are verified
   * (docs/ROADMAP.md, finding 18): anyone could register with someone else's address.
   * While off, emails are marked "skipped" and nothing connects to a mail server.
   */
  EMAIL_ENABLED: booleanString.optional(),
  /** SMTP server. Outside production the defaults reach Mailpit (docker compose). */
  SMTP_HOST: optionalText,
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  /** True for implicit TLS (usually port 465). STARTTLS is used when offered. */
  SMTP_SECURE: booleanString.default(false),
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalText,
  EMAIL_FROM: z.string().trim().min(3).default('DokanFlow <no-reply@localhost>'),
  /** Public origin of the web app, for links in emails. */
  WEB_PUBLIC_URL: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value).origin)
    .default('http://localhost:3000'),

  /** Demo mode: only then is the demo shop ever reset. */
  DEMO_ENABLED: booleanString.default(false),
  DEMO_RESET_HOURS: z.coerce.number().int().min(1).max(168).default(6),
});

export const workerEnvSchema = workerEnvObjectSchema
  .transform((env) => ({
    ...env,
    EMAIL_ENABLED: env.EMAIL_ENABLED ?? env.NODE_ENV !== 'production',
  }))
  .superRefine((env, ctx) => {
    const require = (key: 'SMTP_HOST' | 'SMTP_PASSWORD', message: string) => {
      ctx.addIssue({ code: 'custom', path: [key], message });
    };
    const sendsRealEmail = env.NODE_ENV === 'production' && env.EMAIL_ENABLED;
    if (sendsRealEmail && !env.SMTP_HOST) {
      require('SMTP_HOST', 'Required in production when EMAIL_ENABLED=true');
    }
    if (sendsRealEmail && env.EMAIL_FROM.includes('@localhost')) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'Required in production when EMAIL_ENABLED=true',
      });
    }
    if (env.SMTP_USER && !env.SMTP_PASSWORD) {
      require('SMTP_PASSWORD', 'Required when SMTP_USER is set');
    }
  })
  .transform((env) => ({ ...env, SMTP_HOST: env.SMTP_HOST ?? 'localhost' }));

export type WorkerEnv = z.output<typeof workerEnvSchema>;

/** Validates environment variables. Messages name variables but never echo values. */
export function parseWorkerEnv(source: NodeJS.ProcessEnv): WorkerEnv {
  const result = workerEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}
