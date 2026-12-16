import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertClean } from './bundle.ts';
import { databaseUrls, directUrl } from './database-urls.ts';
import {
  fillSecrets,
  GENERATED_SECRETS,
  generateSecret,
  PACKAGE_DIR,
  serverEnv,
  setValue,
} from './settings.ts';

const example = readFileSync(join(PACKAGE_DIR, 'cpanel.env.example'), 'utf8');

describe('settings', () => {
  it('the committed example holds no secret', () => {
    const values = parseEnv(example);
    for (const key of [...GENERATED_SECRETS, 'NEON_ADMIN_URL', 'REDIS_URL', 'DATABASE_URL']) {
      expect(values[key], key).toBe('');
    }
  });

  it('generates different strong secrets once, and never replaces them', () => {
    const first = fillSecrets(example);
    expect(first.generated).toEqual([...GENERATED_SECRETS]);
    const values = parseEnv(first.text);
    const secrets = GENERATED_SECRETS.map((key) => values[key] ?? '');
    expect(new Set(secrets).size).toBe(secrets.length);
    for (const secret of secrets) expect(secret).toMatch(/^[\w-]{64}$/);
    expect(fillSecrets(first.text)).toEqual({ text: first.text, generated: [] });
  });

  it('sets a value containing "$" literally, and adds missing keys', () => {
    expect(setValue('# a\nKEY=old\nB=1\n', 'KEY', "x$&$'y")).toBe("# a\nKEY=x$&$'y\nB=1\n");
    expect(setValue('B=1\n', 'KEY', 'x')).toBe('B=1\nKEY=x\n');
  });

  it('gives the server only what it needs', () => {
    const settings = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://app_user:p%26w@h/db?sslmode=verify-full#x',
      JWT_ACCESS_SECRET: generateSecret(),
      NEON_ADMIN_URL: 'postgresql://admin:admin-pw@h/db',
      MIGRATION_DATABASE_URL: 'postgresql://dokanflow:owner-pw@h/db',
      DB_OWNER_PASSWORD: 'owner-pw',
      SMTP_HOST: '',
    };
    const text = serverEnv(settings);
    expect(text).not.toMatch(/admin-pw|owner-pw|SMTP_HOST/);
    expect(parseEnv(text)).toEqual({
      NODE_ENV: 'production',
      DATABASE_URL: settings.DATABASE_URL,
      JWT_ACCESS_SECRET: settings.JWT_ACCESS_SECRET,
    });
  });
});

describe('database addresses', () => {
  const admin =
    'postgresql://neondb_owner:pw@ep-cool-sun-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

  it('pools the app and connects migrations directly, whichever address was pasted', () => {
    for (const pasted of [admin, admin.replace('sun-123.', 'sun-123-pooler.')]) {
      const urls = databaseUrls(pasted, { owner: 'o', app: 'a' });
      expect(urls.app).toBe(
        'postgresql://app_user:a@ep-cool-sun-123-pooler.ap-southeast-1.aws.neon.tech/dokanflow?sslmode=verify-full',
      );
      expect(urls.migration).toBe(
        'postgresql://dokanflow:o@ep-cool-sun-123.ap-southeast-1.aws.neon.tech/dokanflow?sslmode=verify-full',
      );
    }
  });

  it('leaves other hosts alone', () => {
    expect(directUrl('postgresql://u:p@localhost:5433/x').host).toBe('localhost:5433');
  });
});

describe('assertClean', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dokanflow-bundle-'));
    mkdirSync(join(dir, 'a'));
    writeFileSync(join(dir, 'a/app.js'), 'export {};');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('accepts plain JavaScript', () => {
    expect(assertClean(dir, ['s3cret'])).toEqual({ files: 1 });
  });

  it.each([
    ['a/addon.node', '', /Native code/],
    ['a/libvips.so.42', '', /Native code/],
    ['a/.env.production', 'A=1', /Env file/],
    ['a/chunk.js', 'const x = "s3cret"', /secret from your settings/],
  ])('refuses %s', (file, content, message) => {
    writeFileSync(join(dir, file), content);
    expect(() => assertClean(dir, ['s3cret'])).toThrow(message);
  });
});

describe('oldSpaceLimitMb', () => {
  const startup = createRequire(import.meta.url)('../templates/startup.cjs') as {
    oldSpaceLimitMb: (execArgv: string[], nodeOptions: string | undefined) => number | null;
  };
  const limit = startup.oldSpaceLimitMb;

  it('reads the command line, as in the cron commands', () => {
    expect(limit(['--max-old-space-size=192'], undefined)).toBe(192);
  });

  it('reads NODE_OPTIONS, as set for the apps in cPanel', () => {
    expect(limit([], '--max-old-space-size=256')).toBe(256);
    expect(limit([], '--enable-source-maps  --max_old_space_size=320')).toBe(320);
  });

  it('lets the command line win over NODE_OPTIONS, as Node does', () => {
    expect(limit(['--max-old-space-size=192'], '--max-old-space-size=256')).toBe(192);
  });

  it('accepts the value as the next argument', () => {
    expect(limit(['--max-old-space-size', '200'], undefined)).toBe(200);
  });

  it('is null when no limit was given', () => {
    expect(limit([], undefined)).toBeNull();
    expect(limit(['--trace-deprecation'], '')).toBeNull();
    expect(limit(['--max-old-space-size=abc'], undefined)).toBeNull();
  });
});
