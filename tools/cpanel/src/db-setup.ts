/**
 * `pnpm cpanel:db-setup`: creates the database and its two roles on Neon, and writes their
 * addresses to .env.cpanel. Safe to re-run (it then only sets the passwords again).
 *
 * The roles are made with SQL on purpose. Roles made in Neon's console belong to
 * neon_superuser and have BYPASSRLS, which would switch tenant isolation off; the API
 * refuses to start with such a role.
 */
import { readFileSync } from 'node:fs';
import { Client, escapeIdentifier, escapeLiteral } from 'pg';
import { APP_ROLE, DATABASE_NAME, databaseUrls, directUrl, OWNER_ROLE } from './database-urls.ts';
import {
  readSettings,
  requireSetting,
  runMain,
  SETTINGS_FILE,
  setValue,
  writePrivate,
} from './settings.ts';

async function connect(url: string): Promise<Client> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
  await client.connect();
  return client;
}

async function ensureRole(admin: Client, role: string, password: string): Promise<void> {
  const existing = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  const name = escapeIdentifier(role);
  const secret = escapeLiteral(password);
  if (existing.rowCount === 0) {
    await admin.query(
      `CREATE ROLE ${name} LOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${secret}`,
    );
    console.log(`✓ created role ${role}`);
  } else {
    await admin.query(`ALTER ROLE ${name} PASSWORD ${secret}`);
    console.log(`✓ role ${role} already existed; password set`);
  }
}

/** Row Level Security only protects shops if neither role can step around it. */
async function assertPlainRoles(admin: Client): Promise<void> {
  const { rows } = await admin.query<{ role: string; bypass: boolean; groups: string[] }>(
    `SELECT r.rolname AS role, r.rolsuper OR r.rolbypassrls AS bypass,
            ARRAY(SELECT g.rolname::text FROM pg_auth_members m
                  JOIN pg_roles g ON g.oid = m.roleid WHERE m.member = r.oid) AS groups
     FROM pg_roles r WHERE r.rolname = ANY($1)`,
    [[OWNER_ROLE, APP_ROLE]],
  );
  for (const { role, bypass, groups } of rows) {
    if (bypass || groups.length > 0) {
      throw new Error(
        `Role ${role} has more rights than it may have (bypasses RLS: ${String(bypass)}, ` +
          `member of: ${groups.join(', ') || 'nothing'}). It was probably made in the Neon ` +
          'console. Delete it there and run this again.',
      );
    }
  }
  console.log('✓ neither role can bypass Row Level Security');
}

runMain(async () => {
  const settings = readSettings();
  const hint = 'Paste it from the Neon console (docs/DEPLOY_CPANEL.md, step 1).';
  const adminUrl = directUrl(requireSetting(settings, 'NEON_ADMIN_URL', hint));
  adminUrl.search = '?sslmode=verify-full';
  const secretHint = 'Run: pnpm cpanel:secrets';
  const passwords = {
    owner: requireSetting(settings, 'DB_OWNER_PASSWORD', secretHint),
    app: requireSetting(settings, 'DB_APP_PASSWORD', secretHint),
  };

  console.log(`Connecting to ${adminUrl.hostname} …`);
  const admin = await connect(adminUrl.toString());
  try {
    await ensureRole(admin, OWNER_ROLE, passwords.owner);
    await ensureRole(admin, APP_ROLE, passwords.app);
    await assertPlainRoles(admin);
    const owner = escapeIdentifier(OWNER_ROLE);
    const database = escapeIdentifier(DATABASE_NAME);
    // Only a member of a role may create a database for it.
    await admin.query(`GRANT ${owner} TO CURRENT_USER`);
    const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      DATABASE_NAME,
    ]);
    if (existing.rowCount === 0) {
      await admin.query(`CREATE DATABASE ${database} OWNER ${owner}`);
      console.log(`✓ created database ${DATABASE_NAME}`);
    } else {
      console.log(`✓ database ${DATABASE_NAME} already existed`);
    }
    await admin.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${database} TO ${escapeIdentifier(APP_ROLE)}`);
  } finally {
    await admin.end();
  }

  const urls = databaseUrls(adminUrl.toString(), passwords);
  for (const url of [urls.migration, urls.app]) {
    const client = await connect(url);
    const { rows } = await client.query<{ role: string }>('SELECT current_user AS role');
    console.log(`✓ can connect as ${rows[0]?.role ?? '?'} to ${new URL(url).hostname}`);
    await client.end();
  }

  let text = readFileSync(SETTINGS_FILE, 'utf8');
  text = setValue(text, 'DATABASE_URL', urls.app);
  text = setValue(text, 'MIGRATION_DATABASE_URL', urls.migration);
  writePrivate(SETTINGS_FILE, text);
  console.log(`\nSaved both addresses in ${SETTINGS_FILE}.`);
  console.log('Next: pnpm cpanel:migrate, then pnpm cpanel:seed');
});
