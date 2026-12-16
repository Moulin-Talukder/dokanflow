import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
export const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
/** The deployment's settings and secrets. Never committed (.gitignore: `.env.*`). */
export const SETTINGS_FILE = resolve(REPO_ROOT, process.env.CPANEL_SETTINGS ?? '.env.cpanel');

/** Generated on this computer by `cpanel:secrets`. */
export const GENERATED_SECRETS = [
  'JWT_ACCESS_SECRET',
  'DB_OWNER_PASSWORD',
  'DB_APP_PASSWORD',
] as const;

/**
 * Everything the server gets. An allow-list, so the Neon admin address, the schema owner's
 * password and the migration address never leave this computer.
 */
export const SERVER_KEYS = [
  'NODE_ENV',
  'LOG_LEVEL',
  'DATABASE_URL',
  'DATABASE_POOL_MAX',
  'REDIS_URL',
  'JWT_ACCESS_SECRET',
  'WEB_PUBLIC_URL',
  'API_PUBLIC_URL',
  'API_CORS_ORIGINS',
  'TRUSTED_PROXY_HOPS',
  'PASSWORD_HASH_CONCURRENCY',
  'PASSWORD_HASH_QUEUE',
  'PAYMENT_PROVIDER',
  'WORKER_CONCURRENCY',
  'RUN_ONCE_MAX_SECONDS',
  'EMAIL_ENABLED',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'EMAIL_FROM',
  'DEMO_ENABLED',
  'DEMO_RESET_HOURS',
] as const;

/** Values that must never appear inside a bundle. */
export const SECRET_KEYS = [
  ...GENERATED_SECRETS,
  'NEON_ADMIN_URL',
  'REDIS_URL',
  'DATABASE_URL',
  'MIGRATION_DATABASE_URL',
  'SMTP_PASSWORD',
] as const;

export type Settings = Readonly<Record<string, string | undefined>>;

/** 48 random bytes, URL-safe, so the value needs no quoting or escaping anywhere. */
export function generateSecret(): string {
  return randomBytes(48).toString('base64url');
}

/** Sets `KEY=value` in env-file text, keeping comments and order. */
export function setValue(text: string, key: string, value: string): string {
  const line = new RegExp(`^${key}=.*$`, 'm');
  // A function, so "$" in a value is not a replacement pattern.
  return line.test(text)
    ? text.replace(line, () => `${key}=${value}`)
    : `${text.trimEnd()}\n${key}=${value}\n`;
}

/** Fills in the secrets that are still empty; existing ones are never changed. */
export function fillSecrets(text: string): { text: string; generated: string[] } {
  const current = parseEnv(text);
  const generated = GENERATED_SECRETS.filter((key) => !current[key]);
  for (const key of generated) text = setValue(text, key, generateSecret());
  return { text, generated };
}

/** The env file for the server: only what it needs, one value per line. */
export function serverEnv(settings: Settings): string {
  const lines = SERVER_KEYS.flatMap((key) => {
    const value = settings[key];
    if (!value) return [];
    if (/['\n]/.test(value)) throw new Error(`${key} may not contain quotes or line breaks`);
    // Single quotes: addresses and passwords may contain "#", "$" and "&".
    return [`${key}='${value}'`];
  });
  return [
    '# Made by `pnpm cpanel:build`. Contains secrets: keep it private (chmod 600).',
    ...lines,
    '',
  ].join('\n');
}

export function readSettings(): Settings {
  if (!existsSync(SETTINGS_FILE)) {
    throw new Error(`${SETTINGS_FILE} does not exist. Run first: pnpm cpanel:secrets`);
  }
  return parseEnv(readFileSync(SETTINGS_FILE, 'utf8'));
}

/** Writes a file that only this user can read. */
export function writePrivate(file: string, text: string): void {
  writeFileSync(file, text, { mode: 0o600 });
  // `mode` only applies to new files.
  chmodSync(file, 0o600);
}

export function requireSetting(settings: Settings, key: string, hint: string): string {
  const value = settings[key];
  if (!value) throw new Error(`${key} is empty in ${SETTINGS_FILE}. ${hint}`);
  return value;
}

/** Runs a script's main function, printing a readable error instead of a stack trace. */
export function runMain(main: () => void | Promise<void>): void {
  Promise.resolve()
    .then(main)
    .catch((error: unknown) => {
      console.error(`\n✗ ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
