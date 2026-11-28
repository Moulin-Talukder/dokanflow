/**
 * Screenshots of every main screen, in light and dark mode, from the demo shop.
 *
 *   pnpm demo:seed && pnpm dev     (or a production build with NEXT_PUBLIC_DEMO_ENABLED=true)
 *   node apps/web/scripts/screenshots.ts --base=http://localhost:3000 --out=docs/screenshots
 *
 * Options: --sizes=desktop,tablet,mobile (default desktop), --public=<dir> also copies
 * the landing-page images (pos, products, customer) there.
 */
import { copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { type Browser, chromium, type Page } from '@playwright/test';

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key = '', value = ''] = arg.replace(/^--/, '').split('=');
    return [key, value];
  }),
);
const base = args.get('base') ?? 'http://localhost:3000';
const outDir = resolve(args.get('out') ?? 'docs/screenshots');
const publicDir = args.get('public') ? resolve(args.get('public') ?? '') : null;

const SIZES = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 1024, height: 768 },
  mobile: { width: 390, height: 844 },
} as const;
type Size = keyof typeof SIZES;
const sizes = (args.get('sizes') ?? 'desktop').split(',') as Size[];

/** Shown on the landing page; copied to --public. */
const LANDING_IMAGES = new Set(['pos', 'products', 'customer']);

async function shoot(page: Page, name: string, size: Size, fullPage = false): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    // Let the theme class settle before capturing.
    await page.waitForTimeout(150);
    const suffix = size === 'desktop' ? '' : `-${size}`;
    const file = resolve(outDir, `${name}${suffix}-${theme}.png`);
    await page.screenshot({ path: file, fullPage });
    console.log(file);
    if (publicDir && size === 'desktop' && LANDING_IMAGES.has(name)) {
      await copyFile(file, resolve(publicDir, `${name}-${theme}.png`));
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  // Skeletons fade into content; wait for them to go.
  await page
    .locator('[data-slot="skeleton"]')
    .first()
    .waitFor({ state: 'detached', timeout: 10_000 })
    .catch(() => undefined);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
}

async function visit(page: Page, path: string): Promise<void> {
  await page.goto(`${base}${path}`);
  await settle(page);
}

async function run(browser: Browser, size: Size): Promise<void> {
  const context = await browser.newContext({ viewport: SIZES[size], colorScheme: 'light' });
  const page = await context.newPage();
  const mobile = size === 'mobile';

  // Public pages.
  await visit(page, '/');
  await shoot(page, 'landing', size);
  await visit(page, '/login');
  await shoot(page, 'login', size);
  await visit(page, '/register');
  await shoot(page, 'register', size);

  // The demo login, as a visitor would use it.
  await page.goto(`${base}/login?demo=1`);
  await page.waitForURL(/\/app$/, { timeout: 20_000 });
  await settle(page);
  await shoot(page, 'home', size);

  // POS with a cart in progress.
  await visit(page, '/app/pos');
  for (const name of [
    'Miniket Rice',
    'Teer Soybean Oil 1 L',
    'Deshi Masoor Dal',
    'Farm Eggs (dozen)',
  ]) {
    await page
      .getByRole('button', {
        name: new RegExp(`^Add ${name.replace(/[()]/g, '\\$&')} to the cart`),
      })
      .click();
  }
  await page.getByLabel('Quantity of Miniket Rice').fill('5');
  await page.getByLabel('Quantity of Teer Soybean Oil 1 L').fill('2');
  await page.locator('#pos-cash').fill('1500');
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await page.waitForTimeout(300);
  await shoot(page, 'pos', size);

  await visit(page, '/app/products');
  await shoot(page, 'products', size);
  await page.getByRole('link', { name: 'Miniket Rice' }).click();
  await page.waitForURL(/\/app\/products\/[0-9a-f-]{36}$/);
  await settle(page);
  await shoot(page, 'product', size, !mobile);

  await visit(page, '/app/categories');
  await shoot(page, 'categories', size);

  await visit(page, '/app/sales');
  await shoot(page, 'sales', size);
  await page.getByRole('link', { name: /^INV-/ }).first().click();
  await page.waitForURL(/\/app\/sales\/[0-9a-f-]{36}$/);
  await settle(page);
  await shoot(page, 'sale', size);
  const saleUrl = page.url();
  await visit(page, `${new URL(saleUrl).pathname}/invoice`);
  await shoot(page, 'invoice-a4', size, true);
  await visit(page, `${new URL(saleUrl).pathname}/invoice?format=receipt`);
  await shoot(page, 'invoice-receipt', size, true);

  await visit(page, '/app/customers');
  await shoot(page, 'customers', size);
  await page.getByRole('link', { name: 'Abdul Karim' }).click();
  await page.waitForURL(/\/app\/customers\/[0-9a-f-]{36}$/);
  await settle(page);
  await shoot(page, 'customer', size);
  await visit(page, `${new URL(page.url()).pathname}/statement`);
  await shoot(page, 'statement', size, true);

  await visit(page, '/app/dues');
  await shoot(page, 'dues', size);
  await visit(page, '/app/staff');
  await shoot(page, 'staff', size);

  await context.close();
}

await mkdir(outDir, { recursive: true });
if (publicDir) await mkdir(publicDir, { recursive: true });
const browser = await chromium.launch();
try {
  for (const size of sizes) {
    await run(browser, size);
  }
} finally {
  await browser.close();
}
