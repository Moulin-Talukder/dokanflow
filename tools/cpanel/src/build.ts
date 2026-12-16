/**
 * `pnpm cpanel:build`: builds everything on this computer and packs it for upload.
 *
 *   dist-cpanel/dokanflow-web.tar.gz   the web app
 *   dist-cpanel/dokanflow-api.tar.gz   the API and the background jobs
 *   dist-cpanel/server.env             settings and secrets for the server
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertClean, copyStandalone, copyTraced } from './bundle.ts';
import {
  PACKAGE_DIR,
  readSettings,
  REPO_ROOT,
  requireSetting,
  runMain,
  SECRET_KEYS,
  serverEnv,
  writePrivate,
} from './settings.ts';

const OUT = join(REPO_ROOT, 'dist-cpanel');
const FONT_WEIGHTS = [400, 600, 700];

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv = {}): void {
  execFileSync(command, args, {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, ...env },
  });
}

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
}

/** Startup files, and a package.json without dependencies: nothing is installed there. */
function addStartupFiles(dir: string, name: string, files: Record<string, string>): void {
  for (const [template, target] of Object.entries({ ...files, 'startup.cjs': 'startup.cjs' })) {
    cpSync(join(PACKAGE_DIR, 'templates', template), join(dir, target));
  }
  const manifest = {
    name,
    version: '1.0.0',
    private: true,
    description: 'Built bundle. Everything it needs is in bundle/; do not run npm install.',
  };
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const build = {
    commit: git('rev-parse', '--short', 'HEAD'),
    uncommittedChanges: git('status', '--porcelain') !== '',
    builtAt: new Date().toISOString(),
  };
  writeFileSync(join(dir, 'build.json'), `${JSON.stringify(build, null, 2)}\n`);
}

function pack(name: string): void {
  const archive = join(OUT, `${name}.tar.gz`);
  run('tar', [
    '--create',
    '--gzip',
    `--file=${archive}`,
    `--directory=${OUT}`,
    '--owner=0',
    '--group=0',
    // The web server may read the code (it is public anyway); secrets are elsewhere.
    '--mode=u=rwX,go=rX',
    name,
  ]);
  console.log(`✓ ${archive} (${(statSync(archive).size / 1e6).toFixed(1)} MB)`);
}

runMain(async () => {
  const settings = readSettings();
  const apiUrl = requireSetting(settings, 'NEXT_PUBLIC_API_URL', 'See cpanel.env.example.');
  if (apiUrl !== `${settings.API_PUBLIC_URL ?? ''}/api`) {
    throw new Error('NEXT_PUBLIC_API_URL must be API_PUBLIC_URL followed by /api');
  }
  for (const key of ['DATABASE_URL', 'REDIS_URL', 'JWT_ACCESS_SECRET']) {
    requireSetting(settings, key, 'See docs/DEPLOY_CPANEL.md, step 1.');
  }
  if (!settings.REDIS_URL?.startsWith('rediss://')) {
    throw new Error('REDIS_URL must start with rediss:// (with TLS). Copy the TCP address.');
  }
  const secrets = SECRET_KEYS.flatMap((key) => settings[key] ?? []);

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  console.log('Building the API and the jobs …');
  run('pnpm', [
    'turbo',
    'run',
    'build',
    '--filter=@dokanflow/api',
    '--filter=@dokanflow/worker',
    '--output-logs=errors-only',
  ]);
  const apiDir = join(OUT, 'dokanflow-api');
  const install = join(OUT, 'install');
  run('pnpm', [
    '--filter=@dokanflow/cpanel',
    'deploy',
    '--prod',
    '--legacy',
    '--config.node-linker=hoisted',
    install,
  ]);
  const fonts = [
    ...['latin', 'latin-ext'].map((script) => `inter/files/inter-${script}`),
    'noto-sans-bengali/files/noto-sans-bengali-bengali',
  ];
  await copyTraced({
    from: install,
    to: join(apiDir, 'bundle'),
    entries: [
      'node_modules/@dokanflow/api/dist/main.js',
      'node_modules/@dokanflow/worker/dist/once.js',
    ],
    extra: [
      ...['inter', 'noto-sans-bengali'].map((f) => `node_modules/@fontsource/${f}/package.json`),
      ...fonts.flatMap((font) =>
        FONT_WEIGHTS.map((w) => `node_modules/@fontsource/${font}-${String(w)}-normal.woff`),
      ),
    ],
  });
  rmSync(install, { recursive: true, force: true });
  addStartupFiles(apiDir, 'dokanflow-api', {
    'api-app.cjs': 'app.cjs',
    'run-jobs.cjs': 'run-jobs.cjs',
  });

  console.log('Building the web app …');
  // Directly, not through turbo: a cached build may have another API address in it.
  run('pnpm', ['--filter=@dokanflow/web', 'build'], {
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_API_URL: apiUrl,
    NEXT_PUBLIC_DEMO_ENABLED: settings.NEXT_PUBLIC_DEMO_ENABLED ?? 'false',
    NEXT_PUBLIC_REPO_URL: settings.NEXT_PUBLIC_REPO_URL ?? '',
  });
  const webDir = join(OUT, 'dokanflow-web');
  copyStandalone(join(REPO_ROOT, 'apps/web'), join(webDir, 'bundle'));
  addStartupFiles(webDir, 'dokanflow-web', { 'web-app.cjs': 'app.cjs' });

  for (const dir of [webDir, apiDir]) {
    const { files } = assertClean(dir, secrets);
    console.log(`✓ ${dir}: ${String(files)} files, no native code, no secrets`);
  }
  pack('dokanflow-web');
  pack('dokanflow-api');
  const envFile = join(OUT, 'server.env');
  writePrivate(envFile, serverEnv(settings));
  console.log(`✓ ${envFile} (secrets: upload it, never share or commit it)`);
});
