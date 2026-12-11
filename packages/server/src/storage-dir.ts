import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Both src/ and dist/ sit three levels below the repo root. */
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

/**
 * Relative STORAGE_DIR values start at the repo root, not the process's working
 * directory, so the API and the worker always agree on the folder.
 */
export function resolveStorageDir(dir: string): string {
  return isAbsolute(dir) ? dir : resolve(repoRoot, dir);
}
