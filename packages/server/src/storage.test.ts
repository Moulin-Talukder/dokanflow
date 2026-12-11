import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InvalidStorageKeyError, LocalDiskStorage } from './storage.js';

describe('LocalDiskStorage', () => {
  let root: string;
  let storage: LocalDiskStorage;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dokanflow-storage-'));
    storage = new LocalDiskStorage(root);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('stores, reads, replaces and deletes a file', async () => {
    const key = 'shop/invoices/sale/a4-completed.pdf';
    expect(await storage.get(key)).toBeNull();
    await storage.put(key, Buffer.from('first'));
    await storage.put(key, Buffer.from('second!'));
    const file = await storage.get(key);
    expect(file?.size).toBe(7);
    expect(file && (await buffer(file.stream)).toString()).toBe('second!');
    // Replacing leaves one file and no temporary ones.
    expect(await readdir(join(root, 'shop/invoices/sale'))).toEqual(['a4-completed.pdf']);
    await storage.delete(key);
    await storage.delete(key);
    expect(await storage.exists(key)).toBe(false);
  });

  it.each(['../escape.pdf', 'a/../../b.pdf', '/etc/passwd', 'a//b', '', '.', 'a/..', 'a\\b'])(
    'refuses the key %j',
    async (key) => {
      await expect(storage.put(key, Buffer.from('x'))).rejects.toThrow(InvalidStorageKeyError);
    },
  );
});
