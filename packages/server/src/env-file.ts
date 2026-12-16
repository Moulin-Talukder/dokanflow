import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Loads settings from a file before they are validated. Variables that are already set
 * in the environment win.
 *
 * - DOKANFLOW_ENV_FILE set: that file and nothing else, and it must exist. Used by the
 *   deployment scripts and on the server, so local settings never mix with real ones.
 * - Otherwise: the repo-root .env of local development, if there is one.
 */
export function loadEnvFile(env: NodeJS.ProcessEnv = process.env): string | null {
  const chosen = env.DOKANFLOW_ENV_FILE;
  if (chosen) {
    const file = resolve(chosen);
    if (!existsSync(file)) {
      throw new Error(`DOKANFLOW_ENV_FILE does not exist: ${file}`);
    }
    process.loadEnvFile(file);
    return file;
  }
  // Both src/ and dist/ sit three levels below the repo root.
  const local = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (!existsSync(local)) return null;
  process.loadEnvFile(local);
  return local;
}
