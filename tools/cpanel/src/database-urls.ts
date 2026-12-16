export const DATABASE_NAME = 'dokanflow';
export const OWNER_ROLE = 'dokanflow';
export const APP_ROLE = 'app_user';

const POOLER_SUFFIX = '-pooler';

/** Neon's direct address: the pooled one without "-pooler" in the first host label. */
export function directUrl(url: string): URL {
  const parsed = new URL(url);
  const [endpoint = '', ...rest] = parsed.hostname.split('.');
  parsed.hostname = [endpoint.replace(new RegExp(`${POOLER_SUFFIX}$`), ''), ...rest].join('.');
  return parsed;
}

/**
 * The two addresses the project uses, made from Neon's admin address: the runtime role on
 * the pooled host, and the schema owner on the direct host (Prisma's migrations need one
 * continuous session, which the pooler's transaction mode does not give).
 */
export function databaseUrls(
  adminUrl: string,
  passwords: { owner: string; app: string },
): { app: string; migration: string } {
  const make = (role: string, password: string, pooled: boolean, sslmode: string) => {
    const url = directUrl(adminUrl);
    if (pooled && url.hostname.endsWith('.neon.tech')) {
      const [endpoint = '', ...rest] = url.hostname.split('.');
      url.hostname = [`${endpoint}${POOLER_SUFFIX}`, ...rest].join('.');
    }
    url.username = role;
    url.password = password;
    url.pathname = `/${DATABASE_NAME}`;
    url.search = `?sslmode=${sslmode}`;
    return url.toString();
  };
  return {
    // verify-full: TLS, and the certificate must be valid for this host.
    app: make(APP_ROLE, passwords.app, true, 'verify-full'),
    migration: make(OWNER_ROLE, passwords.owner, false, 'verify-full'),
  };
}
