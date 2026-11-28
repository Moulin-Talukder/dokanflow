/**
 * The demo shop's data, as a pure and deterministic plan. `demo-seeder.ts` runs it
 * through the real services (so every rule and database trigger applies) and then
 * moves the timestamps back across the last 30 days.
 *
 * Money is in poisha and quantities in base units (grams, millilitres, pieces), as
 * everywhere else. Prices include VAT, like Bangladeshi MRP labels.
 */
import { type ProductUnit } from '@dokanflow/shared';

export interface DemoProduct {
  key: string;
  name: string;
  sku: string;
  barcode: string | null;
  category: string;
  unit: ProductUnit;
  pricePoisha: number;
  costPoisha: number;
  vatRateBp: number | null;
  lowStockThreshold: number | null;
  /** Stock bought before the first sale. */
  openingStock: number;
  /** Stock bought on the restock day (0: none, so it may run low or out). */
  restock: number;
  /** Typical quantities a customer buys, in base units. */
  buys: readonly number[];
  /** Relative popularity. */
  weight: number;
}

export interface DemoCustomer {
  key: string;
  name: string;
  phone: string;
  address: string | null;
  creditLimitPoisha: number | null;
  /** Buys on credit (baki) sometimes. */
  usesCredit: boolean;
}

const kg = (n: number) => Math.round(n * 1000);

export const DEMO_CATEGORIES = [
  'Rice & lentils',
  'Oil & spices',
  'Fresh produce',
  'Dairy & eggs',
  'Drinks & tea',
  'Snacks',
  'Personal care',
  'Household',
] as const;

// One product per line reads like a price list.
// prettier-ignore
export const DEMO_PRODUCTS: readonly DemoProduct[] = [
  { key: 'rice-miniket', name: 'Miniket Rice', sku: 'RIC-MIN', barcode: null, category: 'Rice & lentils', unit: 'gram', pricePoisha: 7800, costPoisha: 7000, vatRateBp: null, lowStockThreshold: kg(50), openingStock: kg(400), restock: kg(150), buys: [kg(2), kg(5), kg(5), kg(10)], weight: 9 },
  { key: 'rice-nazirshail', name: 'Nazirshail Rice', sku: 'RIC-NAZ', barcode: null, category: 'Rice & lentils', unit: 'gram', pricePoisha: 9200, costPoisha: 8300, vatRateBp: null, lowStockThreshold: kg(40), openingStock: kg(180), restock: 0, buys: [kg(2), kg(5)], weight: 4 },
  { key: 'dal-masoor', name: 'Deshi Masoor Dal', sku: 'DAL-DSH', barcode: null, category: 'Rice & lentils', unit: 'gram', pricePoisha: 14000, costPoisha: 12400, vatRateBp: null, lowStockThreshold: kg(25), openingStock: kg(90), restock: 0, buys: [kg(0.5), kg(1), kg(2)], weight: 7 },
  { key: 'oil-teer-1', name: 'Teer Soybean Oil 1 L', sku: 'OIL-TEER-1', barcode: '8941100500012', category: 'Oil & spices', unit: 'piece', pricePoisha: 19500, costPoisha: 18200, vatRateBp: 750, lowStockThreshold: 12, openingStock: 140, restock: 60, buys: [1, 1, 2], weight: 8 },
  { key: 'oil-rup-5', name: 'Rupchanda Soybean Oil 5 L', sku: 'OIL-RUP-5', barcode: '8941161000057', category: 'Oil & spices', unit: 'piece', pricePoisha: 94000, costPoisha: 89000, vatRateBp: 750, lowStockThreshold: 10, openingStock: 30, restock: 0, buys: [1], weight: 2 },
  { key: 'spice-turmeric', name: 'Radhuni Turmeric Powder 200 g', sku: 'SPC-RAD-HL', barcode: '8941100511223', category: 'Oil & spices', unit: 'piece', pricePoisha: 11500, costPoisha: 9800, vatRateBp: 750, lowStockThreshold: 8, openingStock: 60, restock: 0, buys: [1], weight: 3 },
  { key: 'oil-mustard', name: 'Radhuni Mustard Oil 1 L', sku: 'OIL-RAD-MS', barcode: '8941100512060', category: 'Oil & spices', unit: 'piece', pricePoisha: 32000, costPoisha: 29000, vatRateBp: 750, lowStockThreshold: 6, openingStock: 40, restock: 0, buys: [1], weight: 2 },
  { key: 'veg-onion', name: 'Deshi Onion', sku: 'VEG-ONI', barcode: null, category: 'Fresh produce', unit: 'gram', pricePoisha: 8500, costPoisha: 7200, vatRateBp: null, lowStockThreshold: kg(15), openingStock: kg(160), restock: kg(60), buys: [kg(0.5), kg(1), kg(2)], weight: 9 },
  { key: 'veg-potato', name: 'Potato', sku: 'VEG-POT', barcode: null, category: 'Fresh produce', unit: 'gram', pricePoisha: 5000, costPoisha: 4100, vatRateBp: null, lowStockThreshold: kg(20), openingStock: kg(200), restock: kg(80), buys: [kg(1), kg(2), kg(3)], weight: 8 },
  { key: 'veg-chilli', name: 'Green Chilli', sku: 'VEG-CHL', barcode: null, category: 'Fresh produce', unit: 'gram', pricePoisha: 16000, costPoisha: 12000, vatRateBp: null, lowStockThreshold: kg(2), openingStock: kg(20), restock: kg(5), buys: [250, 250, 500], weight: 5 },
  { key: 'egg-dozen', name: 'Farm Eggs (dozen)', sku: 'EGG-DZN', barcode: null, category: 'Dairy & eggs', unit: 'piece', pricePoisha: 15000, costPoisha: 13500, vatRateBp: null, lowStockThreshold: 8, openingStock: 70, restock: 0, buys: [1, 1, 2], weight: 6 },
  { key: 'milk-aarong', name: 'Aarong Dairy Milk 1 L', sku: 'DRY-ARG-1', barcode: '8941193000016', category: 'Dairy & eggs', unit: 'piece', pricePoisha: 10000, costPoisha: 9000, vatRateBp: null, lowStockThreshold: 12, openingStock: 80, restock: 40, buys: [1, 2], weight: 5 },
  { key: 'milk-dano', name: 'Dano Milk Powder 500 g', sku: 'DRY-DAN-5', barcode: '8941102300504', category: 'Dairy & eggs', unit: 'piece', pricePoisha: 43000, costPoisha: 39500, vatRateBp: 750, lowStockThreshold: 4, openingStock: 25, restock: 0, buys: [1], weight: 2 },
  { key: 'tea-ispahani', name: 'Ispahani Mirzapore Tea 400 g', sku: 'TEA-ISP-4', barcode: '8941100300407', category: 'Drinks & tea', unit: 'piece', pricePoisha: 26500, costPoisha: 24000, vatRateBp: 750, lowStockThreshold: 6, openingStock: 40, restock: 0, buys: [1], weight: 3 },
  { key: 'drink-mango', name: 'Pran Mango Drink 250 ml', sku: 'BEV-PRN-MG', barcode: '8941100650250', category: 'Drinks & tea', unit: 'piece', pricePoisha: 3000, costPoisha: 2500, vatRateBp: 750, lowStockThreshold: 24, openingStock: 240, restock: 0, buys: [1, 2, 4], weight: 6 },
  { key: 'drink-mojo', name: 'Mojo 500 ml', sku: 'BEV-MOJ-5', barcode: '8941100651509', category: 'Drinks & tea', unit: 'piece', pricePoisha: 4000, costPoisha: 3300, vatRateBp: 750, lowStockThreshold: 24, openingStock: 72, restock: 0, buys: [1, 2], weight: 6 },
  { key: 'snack-chanachur', name: 'Pran Chanachur 150 g', sku: 'SNK-PRN-CH', barcode: '8941100620154', category: 'Snacks', unit: 'piece', pricePoisha: 5000, costPoisha: 4100, vatRateBp: 750, lowStockThreshold: 12, openingStock: 120, restock: 0, buys: [1, 2], weight: 4 },
  { key: 'snack-biscuit', name: 'Olympic Energy Plus Biscuit', sku: 'SNK-OLY-EP', barcode: '8941161100078', category: 'Snacks', unit: 'piece', pricePoisha: 2000, costPoisha: 1650, vatRateBp: 750, lowStockThreshold: 30, openingStock: 300, restock: 0, buys: [1, 2, 3], weight: 5 },
  { key: 'care-lux', name: 'Lux Soft Touch Soap 100 g', sku: 'CAR-LUX-1', barcode: '8941100700108', category: 'Personal care', unit: 'piece', pricePoisha: 7500, costPoisha: 6300, vatRateBp: 750, lowStockThreshold: 12, openingStock: 120, restock: 0, buys: [1, 2, 3], weight: 3 },
  { key: 'home-wheel', name: 'Wheel Washing Powder 1 kg', sku: 'HOM-WHL-1', barcode: '8941100800105', category: 'Household', unit: 'piece', pricePoisha: 14500, costPoisha: 12800, vatRateBp: 750, lowStockThreshold: 6, openingStock: 45, restock: 0, buys: [1], weight: 2 },
];

// prettier-ignore
export const DEMO_CUSTOMERS: readonly DemoCustomer[] = [
  { key: 'karim', name: 'Abdul Karim', phone: '01712345678', address: 'House 12, Road 3, Mirpur 10', creditLimitPoisha: 500_000, usesCredit: true },
  { key: 'rina', name: 'Rina Akter', phone: '01819234567', address: 'Block C, Mirpur 11', creditLimitPoisha: 300_000, usesCredit: true },
  { key: 'habib', name: 'Habibur Rahman', phone: '01911456789', address: null, creditLimitPoisha: 800_000, usesCredit: true },
  { key: 'shirin', name: 'Shirin Sultana', phone: '01552678901', address: 'Pallabi, Section 12', creditLimitPoisha: 200_000, usesCredit: true },
  { key: 'jamal', name: 'Jamal Uddin', phone: '01633789012', address: null, creditLimitPoisha: 0, usesCredit: false },
  { key: 'farzana', name: 'Farzana Haque', phone: '01744890123', address: 'Kazipara, Mirpur', creditLimitPoisha: 400_000, usesCredit: true },
  { key: 'milon', name: 'Milon Sarker', phone: '01355901234', address: null, creditLimitPoisha: null, usesCredit: false },
  { key: 'tania', name: 'Tania Islam', phone: '01866012345', address: 'Shewrapara', creditLimitPoisha: 250_000, usesCredit: true },
];

export type DemoPayment =
  | { method: 'cash' }
  | { method: 'card' }
  | { method: 'mobile_wallet' }
  | { method: 'due' }
  /** Part cash now, the rest on the customer's account. */
  | { method: 'cash_and_due'; duePoisha: number };

export interface DemoSale {
  kind: 'sale';
  /** Minutes after the start of the 30-day window. */
  at: number;
  lines: { product: string; quantity: number }[];
  customer: string | null;
  payment: DemoPayment;
}

export interface DemoCollection {
  kind: 'collection';
  at: number;
  customer: string;
  amountPoisha: number;
  method: 'cash' | 'mobile_wallet';
}

export interface DemoRestock {
  kind: 'restock';
  at: number;
}

export type DemoEvent = DemoSale | DemoCollection | DemoRestock;

export const DEMO_DAYS = 30;
const MINUTES_PER_DAY = 24 * 60;
/** Shop hours in Asia/Dhaka: 09:00 to 22:00. */
const OPEN_MINUTE = 9 * 60;
const CLOSE_MINUTE = 22 * 60;
const RESTOCK_DAY = 15;

/** mulberry32: a tiny seeded PRNG, so the demo is the same on every run. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function pick<T>(random: () => number, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
}

function pickWeighted(random: () => number, products: readonly DemoProduct[]): DemoProduct {
  const total = products.reduce((sum, p) => sum + p.weight, 0);
  let r = random() * total;
  for (const p of products) {
    r -= p.weight;
    if (r < 0) return p;
  }
  const last = products.at(-1);
  if (!last) throw new Error('pick from an empty product list');
  return last;
}

/** Line total in poisha, VAT included, rounded half up for loose goods (docs/SCHEMA.md). */
export function lineAmount(product: DemoProduct, quantity: number): number {
  if (product.unit === 'piece') return quantity * product.pricePoisha;
  return Math.floor((quantity * product.pricePoisha + 500) / 1000);
}

/**
 * Thirty days of trading: 8 to 16 sales a day (more on Fridays and Saturdays), a
 * restock on day 15, and dues collected now and then. Stock and customer balances
 * are simulated, so no sale oversells and no due goes over a credit limit.
 * `todayMinutes` caps the last day at the current time, so nothing is in the future.
 */
export function buildDemoPlan(options: {
  seed?: number;
  products?: readonly DemoProduct[];
  customers?: readonly DemoCustomer[];
  days?: number;
  salesPerDay?: readonly [number, number];
  todayMinutes: number;
}): DemoEvent[] {
  const random = seededRandom(options.seed ?? 20261128);
  const products = options.products ?? DEMO_PRODUCTS;
  const customers = options.customers ?? DEMO_CUSTOMERS;
  const days = options.days ?? DEMO_DAYS;
  const [minSales, maxSales] = options.salesPerDay ?? [8, 16];
  const stock = new Map(products.map((p) => [p.key, p.openingStock]));
  const balance = new Map(customers.map((c) => [c.key, 0]));
  const events: DemoEvent[] = [];

  for (let day = 0; day < days; day += 1) {
    const isLast = day === days - 1;
    const close = isLast ? Math.min(CLOSE_MINUTE, options.todayMinutes - 5) : CLOSE_MINUTE;
    if (close <= OPEN_MINUTE) continue;
    const dayStart = day * MINUTES_PER_DAY;

    if (day === RESTOCK_DAY) {
      events.push({ kind: 'restock', at: dayStart + OPEN_MINUTE - 60 });
      for (const p of products) stock.set(p.key, (stock.get(p.key) ?? 0) + p.restock);
    }

    // Day 0 is a Saturday in the demo's story; the weekend (Fri/Sat) is busier.
    const weekend = day % 7 === 0 || day % 7 === 6;
    const count = Math.floor(minSales + random() * (maxSales - minSales + 1)) + (weekend ? 3 : 0);
    const times = Array.from({ length: count }, () =>
      Math.floor(OPEN_MINUTE + random() * (close - OPEN_MINUTE)),
    ).sort((a, b) => a - b);

    for (const minute of times) {
      const lines: DemoSale['lines'] = [];
      const lineCount = 1 + Math.floor(random() * random() * 5);
      for (let i = 0; i < lineCount; i += 1) {
        const product = pickWeighted(random, products);
        if (lines.some((l) => l.product === product.key)) continue;
        const quantity = pick(random, product.buys);
        const left = stock.get(product.key) ?? 0;
        if (quantity > left) continue;
        stock.set(product.key, left - quantity);
        lines.push({ product: product.key, quantity });
      }
      if (lines.length === 0) continue;

      const total = lines.reduce((sum, l) => {
        const product = products.find((p) => p.key === l.product);
        return product ? sum + lineAmount(product, l.quantity) : sum;
      }, 0);

      let customer: DemoCustomer | null =
        customers.length > 0 && random() < 0.32 ? pick(random, customers) : null;
      let payment: DemoPayment;
      const roll = random();
      if (customer?.usesCredit && roll < 0.5) {
        const limit = customer.creditLimitPoisha ?? Number.MAX_SAFE_INTEGER;
        const owed = balance.get(customer.key) ?? 0;
        const due = roll < 0.25 ? total : Math.floor(total / 2 / 100) * 100;
        if (due > 0 && owed + due <= limit) {
          balance.set(customer.key, owed + due);
          payment = due === total ? { method: 'due' } : { method: 'cash_and_due', duePoisha: due };
        } else {
          payment = { method: 'cash' };
        }
      } else if (roll < 0.62) {
        payment = { method: 'cash' };
      } else if (roll < 0.86) {
        payment = { method: 'mobile_wallet' };
      } else {
        payment = { method: 'card' };
      }
      if (payment.method === 'cash' && random() < 0.5) customer = null;
      events.push({
        kind: 'sale',
        at: dayStart + minute,
        lines,
        customer: customer?.key ?? null,
        payment,
      });
    }

    // Some customers settle part of their baki every few days, at closing time (after
    // the day's sales, which the balances above already include).
    if (day % 4 === 3) {
      for (const c of customers) {
        const owed = balance.get(c.key) ?? 0;
        if (owed < 50_000 || random() < 0.4) continue;
        const amount = Math.floor((owed * (0.3 + random() * 0.5)) / 10_000) * 10_000;
        if (amount <= 0) continue;
        balance.set(c.key, owed - amount);
        events.push({
          kind: 'collection',
          at: dayStart + close + 1,
          customer: c.key,
          amountPoisha: amount,
          method: random() < 0.6 ? 'cash' : 'mobile_wallet',
        });
      }
    }
  }
  return events.sort((a, b) => a.at - b.at);
}

/** Taka notes a customer would hand over for `total`: the next ৳100, ৳500 or ৳1,000. */
export function tenderFor(total: number, random: () => number): number {
  const steps = [10_000, 50_000, 100_000];
  const step = steps[Math.floor(random() * steps.length)] ?? 10_000;
  return Math.ceil(total / step) * step;
}
