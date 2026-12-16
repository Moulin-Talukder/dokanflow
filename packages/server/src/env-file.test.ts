import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEnvFile } from './env-file.js';

describe('loadEnvFile', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dokanflow-env-'));
    vi.stubEnv('DF_TEST_A', undefined);
    vi.stubEnv('DF_TEST_B', 'already set');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it('loads the file named in DOKANFLOW_ENV_FILE; variables already set win', () => {
    const file = join(dir, 'server.env');
    writeFileSync(file, 'DF_TEST_A=from file\nDF_TEST_B=from file\n');
    expect(loadEnvFile({ DOKANFLOW_ENV_FILE: file })).toBe(file);
    expect(process.env.DF_TEST_A).toBe('from file');
    expect(process.env.DF_TEST_B).toBe('already set');
  });

  it('fails, rather than falling back to local settings, when that file is missing', () => {
    expect(() => loadEnvFile({ DOKANFLOW_ENV_FILE: join(dir, 'nope.env') })).toThrow(
      /does not exist/,
    );
  });
});
