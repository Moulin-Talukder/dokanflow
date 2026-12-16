import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/** Needed only by the image optimizer, which is off, and native code (sharp). */
const WEB_EXCLUDED = /^(sharp|@img\/.+|detect-libc|semver)$/;

/** Every file under `dir`, relative to it. Throws on anything that is not a file or folder. */
export function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((entry) => {
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory()) return [];
    if (!entry.isFile()) throw new Error(`Not a plain file: ${path}`);
    return [relative(dir, path)];
  });
}

function copyFile(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { dereference: true });
}

/**
 * Copies the files that the entry points can load, found by following their imports. A
 * full production install is over 400 MB, mostly Prisma's command-line tools.
 */
export async function copyTraced(options: {
  from: string;
  to: string;
  entries: readonly string[];
  /** Files that are opened by name at run time, which tracing cannot see. */
  extra: readonly string[];
}): Promise<void> {
  const { nodeFileTrace } = await import('@vercel/nft');
  const { from, to } = options;
  const { fileList } = await nodeFileTrace(
    options.entries.map((entry) => resolve(from, entry)),
    { base: from, processCwd: from },
  );
  for (const file of [...fileList, ...options.extra]) {
    if (statSync(resolve(from, file)).isFile()) copyFile(resolve(from, file), resolve(to, file));
  }
}

interface FoundPackage {
  name: string;
  dir: string;
  version: string;
}

/** The real packages in pnpm's node_modules/.pnpm (the rest are links to these). */
function pnpmPackages(nodeModules: string): FoundPackage[] {
  const store = join(nodeModules, '.pnpm');
  const found: FoundPackage[] = [];
  for (const id of readdirSync(store)) {
    const scopeRoot = join(store, id, 'node_modules');
    if (id === 'node_modules' || !existsSync(scopeRoot)) continue;
    const names = readdirSync(scopeRoot).flatMap((name) =>
      name.startsWith('@')
        ? readdirSync(join(scopeRoot, name)).map((child) => `${name}/${child}`)
        : [name],
    );
    for (const name of names) {
      const dir = join(scopeRoot, name);
      if (realpathSync(dir) !== resolve(dir)) continue;
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        version?: string;
      };
      found.push({ name, dir, version: manifest.version ?? '' });
    }
  }
  return found;
}

/**
 * Copies Next.js's standalone output as plain folders. pnpm's version of it is held
 * together by symbolic links, which do not survive every upload and extraction.
 */
export function copyStandalone(webDir: string, to: string): void {
  const standalone = join(webDir, '.next/standalone');
  const versions = new Map<string, string>();
  for (const { name, dir, version } of pnpmPackages(join(standalone, 'node_modules'))) {
    if (WEB_EXCLUDED.test(name)) continue;
    const other = versions.get(name);
    if (other !== undefined && other !== version) {
      throw new Error(`The web app needs two versions of ${name}: ${other} and ${version}`);
    }
    versions.set(name, version);
    cpSync(dir, join(to, 'node_modules', name), { recursive: true });
  }
  if (!versions.has('next')) throw new Error('Next.js is missing from the standalone output');
  cpSync(join(standalone, 'apps/web'), join(to, 'apps/web'), {
    recursive: true,
    filter: (path) => !path.startsWith(join(standalone, 'apps/web/node_modules')),
  });
  // `next build` leaves these two for a CDN; here the app serves them itself.
  cpSync(join(webDir, '.next/static'), join(to, 'apps/web/.next/static'), { recursive: true });
  cpSync(join(webDir, 'public'), join(to, 'apps/web/public'), { recursive: true });
}

/** Refuses a bundle with native code, env files or any of the given secrets in it. */
export function assertClean(dir: string, secrets: readonly string[]): { files: number } {
  const files = listFiles(dir);
  for (const file of files) {
    if (file.endsWith('.node') || /\.so(\.\d+)*$/.test(file)) {
      throw new Error(`Native code in the bundle (may not run on the server): ${file}`);
    }
    if (/(^|\/)\.env/.test(file)) throw new Error(`Env file in the bundle: ${file}`);
    const content = readFileSync(join(dir, file));
    if (secrets.some((secret) => content.includes(secret))) {
      throw new Error(`A secret from your settings is inside the bundle: ${file}`);
    }
  }
  return { files: files.length };
}
