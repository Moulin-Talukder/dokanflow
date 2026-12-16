/**
 * `pnpm cpanel:check`: checks the live site from the outside, as a visitor would use it:
 * https, headers, health, login, the demo login, a sale and its invoice, and whether the
 * per-address limits can be dodged with made-up headers.
 *
 * Options:
 *   --web=https://… --api=https://…   other addresses than in .env.cpanel
 *   --wait-pdf=7                      wait up to this many minutes for cron to make a PDF
 *   --skip-limits                     leave out the last check (it uses up your address's
 *                                     limit for public payment pages for one minute)
 *
 * It makes one sale in the demo shop and voids it again.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import {
  authResponseSchema,
  calculateSale,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  DEMO_ACCOUNT,
  documentSchema,
  formatPoisha,
  IDEMPOTENCY_HEADER,
  productListResponseSchema,
  saleSchema,
} from '@dokanflow/shared';
import { runMain, SETTINGS_FILE, type Settings } from './settings.ts';

const args = new Map(
  process.argv.slice(2).map((arg): [string, string] => {
    const [key = '', ...value] = arg.replace(/^--/, '').split('=');
    return [key, value.join('=')];
  }),
);

class CheckFailed extends Error {}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailed(message);
}

let passed = 0;
let failed = 0;

/** Runs one check and prints the result. Returns undefined when it failed. */
async function check<T>(name: string, run: () => Promise<T>, hint?: string): Promise<T | null> {
  const started = Date.now();
  try {
    const result = await run();
    passed += 1;
    console.log(`✓ ${name} (${String(Date.now() - started)} ms)`);
    return result;
  } catch (error) {
    failed += 1;
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
    const message = error instanceof Error ? error.message : String(error);
    console.log(`✗ ${name}\n    ${message}${cause ? ` (${cause})` : ''}`);
    if (hint) console.log(`    → ${hint}`);
    return null;
  }
}

interface Reply {
  status: number;
  headers: Headers;
  text: string;
  json(): unknown;
}

async function call(url: string, init: RequestInit = {}): Promise<Reply> {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(60_000),
    ...init,
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    json: () => {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new CheckFailed(
          `expected JSON, got status ${String(response.status)}: ${text.slice(0, 120)}`,
        );
      }
    },
  };
}

function expectStatus(reply: Reply, status: number): Reply {
  expect(
    reply.status === status,
    `expected status ${String(status)}, got ${String(reply.status)}: ${reply.text.slice(0, 200)}`,
  );
  return reply;
}

runMain(async () => {
  const settings: Settings = existsSync(SETTINGS_FILE)
    ? parseEnv(readFileSync(SETTINGS_FILE, 'utf8'))
    : {};
  const web = args.get('web') ?? settings.WEB_PUBLIC_URL;
  const apiOrigin = args.get('api') ?? settings.API_PUBLIC_URL;
  if (!web || !apiOrigin) throw new Error('Give --web=https://… and --api=https://…');
  const api = `${apiOrigin}/api`;
  console.log(`Web: ${web}\nAPI: ${apiOrigin}\n`);

  // What the web app's own requests carry.
  const fromWeb = { origin: web, 'content-type': 'application/json' };
  const csrf = { [CSRF_HEADER]: CSRF_HEADER_VALUE };
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    call(`${api}${path}`, {
      method: 'POST',
      headers: { ...fromWeb, ...csrf, ...headers },
      body: JSON.stringify(body),
    });

  console.log('Web app');
  const page = await check(
    'the landing page loads over https',
    async () => {
      const reply = expectStatus(await call(web), 200);
      expect(reply.text.includes('DokanFlow'), 'the page does not mention DokanFlow');
      return reply;
    },
    "Guide, step 9. Look at the web app's log first.",
  );
  if (page) {
    await check('scripts and images load', async () => {
      const script = /\/_next\/static\/[^"']+\.js/.exec(page.text)?.[0];
      expect(script, 'found no script in the page');
      expectStatus(await call(`${web}${script}`), 200);
      expectStatus(await call(`${web}/icon.svg`), 200);
    });
    await check('security headers are set', () => {
      const csp = page.headers.get('content-security-policy') ?? '';
      expect(csp.includes(`connect-src 'self' ${apiOrigin}`), 'the CSP does not name the API');
      expect(csp.includes("frame-ancestors 'none'"), 'the page can be framed');
      expect(page.headers.has('strict-transport-security'), 'no Strict-Transport-Security');
      // Passenger adds its own X-Powered-By, which an app cannot remove.
      expect(!page.headers.get('x-powered-by')?.includes('Next'), 'X-Powered-By names Next.js');
      return Promise.resolve();
    });
  }
  await check('the image optimizer is off', async () => {
    const reply = await call(`${web}/_next/image?url=%2Ficon.svg&w=640&q=75`);
    expect(reply.status >= 400, `it answered with status ${String(reply.status)}`);
  });
  await check(
    'http redirects to https',
    async () => {
      for (const origin of [web, apiOrigin]) {
        const reply = await call(origin.replace(/^https:/, 'http:'));
        const target = reply.headers.get('location') ?? '';
        expect(
          reply.status >= 300 && reply.status < 400 && target.startsWith('https://'),
          `${origin} over http answers ${String(reply.status)} instead of redirecting`,
        );
      }
    },
    'cPanel > Domains: turn on "Force HTTPS Redirect" for both subdomains.',
  );

  console.log('\nAPI');
  const alive = await check(
    'the API runs',
    async () => expectStatus(await call(`${api}/health/live`), 200),
    "Guide, step 9. Look at the API's log: it names any setting that is wrong.",
  );
  if (!alive) {
    console.log(`\n${String(passed)} passed, ${String(failed)} failed. Fix the API first.`);
    process.exitCode = 1;
    return;
  }
  await check(
    'it reaches the database and Redis',
    async () => {
      // A sleeping Neon database needs a moment; the answer is cached for 10 seconds.
      let reply = await call(`${api}/health`);
      if (reply.status === 503) {
        await sleep(11_000);
        reply = await call(`${api}/health`);
      }
      expectStatus(reply, 200);
    },
    'The log says which one failed. Check DATABASE_URL and REDIS_URL in server.env.',
  );
  await check('API docs are not public', async () => {
    expectStatus(await call(`${api}/docs`), 404);
    expectStatus(await call(`${api}/docs-json`), 404);
  });
  await check(
    'only the web app may call it from a browser',
    async () => {
      const preflight = (origin: string) =>
        call(`${api}/auth/login`, {
          method: 'OPTIONS',
          headers: {
            origin,
            'access-control-request-method': 'POST',
            'access-control-request-headers': `content-type,${CSRF_HEADER}`,
          },
        });
      const own = await preflight(web);
      expect(
        own.headers.get('access-control-allow-origin') === web &&
          own.headers.get('access-control-allow-credentials') === 'true',
        `the web app is refused (status ${String(own.status)})`,
      );
      const other = await preflight('https://attacker.example');
      expect(!other.headers.has('access-control-allow-origin'), 'another site is allowed too');
    },
    'API_CORS_ORIGINS must be exactly the web address, without a slash at the end.',
  );

  console.log('\nLogin');
  await check('a wrong password is refused', async () => {
    const identifier = `nobody-${randomUUID().slice(0, 8)}@example.com`;
    expectStatus(await post('/auth/login', { identifier, password: 'not-the-password' }), 401);
  });
  await check('login without the CSRF header is refused', async () => {
    const reply = await call(`${api}/auth/login`, {
      method: 'POST',
      headers: fromWeb,
      body: JSON.stringify({ identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password }),
    });
    expectStatus(reply, 403);
  });
  const session = await check(
    'the demo login works, with a safe cookie',
    async () => {
      const reply = await post('/auth/login', {
        identifier: DEMO_ACCOUNT.email,
        password: DEMO_ACCOUNT.password,
      });
      const body = authResponseSchema.parse(expectStatus(reply, 200).json());
      expect(body.session.user.isDemo, 'the account is not marked as the demo account');
      const cookie = reply.headers.getSetCookie().find((c) => c.includes('dokanflow_rt=')) ?? '';
      expect(cookie.startsWith('__Host-'), 'the cookie has no __Host- prefix');
      for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) {
        expect(cookie.includes(flag), `the cookie has no ${flag}`);
      }
      return { token: body.accessToken, cookie: cookie.split(';')[0] ?? '' };
    },
    'Was the demo shop created? pnpm cpanel:seed',
  );

  if (session) {
    let { token, cookie } = session;
    const auth = () => ({ authorization: `Bearer ${token}` });
    const get = (path: string) => call(`${api}${path}`, { headers: { ...fromWeb, ...auth() } });

    await check('the session can be renewed', async () => {
      const reply = expectStatus(await post('/auth/refresh', {}, { cookie }), 200);
      token = authResponseSchema.parse(reply.json()).accessToken;
      cookie =
        reply.headers
          .getSetCookie()
          .find((c) => c.includes('dokanflow_rt='))
          ?.split(';')[0] ?? '';
    });
    await check('the demo account cannot change its password', async () => {
      const body = { currentPassword: DEMO_ACCOUNT.password, newPassword: 'another-password-1' };
      expectStatus(await post('/auth/change-password', body, { ...auth(), cookie }), 403);
    });

    console.log('\nPoint of sale');
    await check('the POS page loads', async () => {
      expectStatus(await call(`${web}/app/pos`), 200);
    });
    const product = await check('products are listed', async () => {
      const reply = expectStatus(await get('/products?pageSize=100'), 200);
      const { items } = productListResponseSchema.parse(reply.json());
      const found = items.find((p) => p.unit === 'piece' && p.stockQuantity > 0 && !p.archived);
      expect(found, 'no product sold by the piece is in stock');
      return found;
    });
    const sale =
      product &&
      (await check('a sale can be made', async () => {
        const line = { productId: product.id, quantity: 1, discount: null };
        const total = calculateSale(
          [
            {
              unit: product.unit,
              quantity: 1,
              unitPricePoisha: product.pricePoisha,
              vatRateBp: product.vatRateBp,
              discount: null,
            },
          ],
          null,
        );
        expect(total.ok, 'the total could not be calculated');
        const { totalPoisha } = total.totals;
        const body = {
          lines: [line],
          payment: { method: 'cash', tenderedPoisha: totalPoisha },
          expectedTotalPoisha: totalPoisha,
        };
        const headers = { ...auth(), [IDEMPOTENCY_HEADER]: randomUUID() };
        const made = saleSchema.parse(
          expectStatus(await post('/sales', body, headers), 201).json(),
        );
        // Sending the same sale again (a lost answer) must not sell twice.
        const again = expectStatus(await post('/sales', body, headers), 200).json();
        expect(saleSchema.parse(again).id === made.id, 'repeating the request sold twice');
        return made;
      }));

    if (sale) {
      console.log('\nInvoice');
      await check(`invoice ${sale.invoiceNumber} can be read`, async () => {
        const stored = saleSchema.parse(expectStatus(await get(`/sales/${sale.id}`), 200).json());
        expect(stored.totalPoisha === sale.totalPoisha, 'its total is different');
        expectStatus(await call(`${web}/app/sales/${sale.id}/invoice`), 200);
        console.log(`    ${stored.shopName}, total ${formatPoisha(stored.totalPoisha)}`);
      });
      const waitMinutes = Number(args.get('wait-pdf') ?? 0);
      await check(
        waitMinutes > 0 ? 'its PDF is made by the cron job' : 'its PDF can be requested',
        async () => {
          const path = `/sales/${sale.id}/invoice-pdf`;
          const reply = await post(path, { format: 'a4' }, auth());
          expect(reply.status < 300, `status ${String(reply.status)}: ${reply.text}`);
          let document = documentSchema.parse(reply.json());
          const deadline = Date.now() + waitMinutes * 60_000;
          while (document.status === 'pending' && Date.now() < deadline) {
            await sleep(10_000);
            document = documentSchema.parse(
              expectStatus(await get(`/documents/${document.id}`), 200).json(),
            );
          }
          if (waitMinutes === 0) return;
          expect(document.status === 'ready', `it is still "${document.status}"`);
          const file = expectStatus(await get(`/documents/${document.id}/file`), 200);
          expect(file.text.startsWith('%PDF'), 'the file is not a PDF');
        },
        'Guide, step 7: is the cron job set up? See ~/dokanflow-data/jobs.log',
      );
      await check('the test sale is voided again', async () => {
        const reply = await post(`/sales/${sale.id}/void`, { reason: 'Live site check' }, auth());
        expect(reply.status < 300, `status ${String(reply.status)}: ${reply.text.slice(0, 200)}`);
      });
    }
    await check('logging out ends the session', async () => {
      expect((await post('/auth/logout', {}, { cookie })).status < 300, 'logout failed');
      expectStatus(await post('/auth/refresh', {}, { cookie }), 401);
    });
  }

  if (!args.has('skip-limits')) {
    console.log('\nLimits');
    await check(
      'made-up address headers do not get around the limits',
      async () => {
        // 60 requests a minute per address are allowed on this public page. Each request
        // below claims a new address; the limit must still stop them.
        const limit = 60;
        for (let i = 0; i <= limit + 5; i++) {
          const fake = `10.${String(i)}.1.1`;
          const reply = await call(`${api}/payments/intents/DF${randomBytes(16).toString('hex')}`, {
            headers: {
              'x-forwarded-for': fake,
              'x-real-ip': fake,
              'x-client-ip': fake,
              'cf-connecting-ip': fake,
              forwarded: `for=${fake}`,
            },
          });
          if (reply.status === 429) return;
        }
        throw new CheckFailed('no request was stopped, although all came from one address');
      },
      'TRUSTED_PROXY_HOPS does not fit this server. Guide, step 9: "Client addresses".',
    );
  }

  console.log(`\n${String(passed)} passed, ${String(failed)} failed.`);
  if (failed > 0) process.exitCode = 1;
});
