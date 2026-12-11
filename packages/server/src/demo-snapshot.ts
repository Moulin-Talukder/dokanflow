import { Prisma, type TransactionClient } from '@dokanflow/db';
import { addDays, daysBetween, localDateTime } from '@dokanflow/shared';
import { z } from 'zod';
import { generateDailyReport } from './reports.js';

/**
 * The tables that make up the demo shop's seeded state, parents first. stock_levels and
 * customer_balances are missing on purpose: the database triggers rebuild them from the
 * movements and the ledger, which also re-checks that the restored data is consistent.
 */
const TABLES = [
  'categories',
  'products',
  'customers',
  'stock_movements',
  'sales',
  'sale_items',
  'sale_payments',
  'due_payments',
  'customer_ledger_entries',
  'invoice_counters',
] as const;
type TableName = (typeof TABLES)[number];

const rowSchema = z.record(z.string().regex(/^[a-z_]+$/), z.json());
type Row = z.infer<typeof rowSchema>;
export type SnapshotTables = Record<TableName, Row[]>;

const snapshotSchema = z.object(
  Object.fromEntries(TABLES.map((table) => [table, z.array(rowSchema)])) as Record<
    TableName,
    z.ZodArray<typeof rowSchema>
  >,
);

/** Days of reports kept ready in a freshly reset demo shop. */
const DEMO_REPORT_DAYS = 7;

/**
 * Saves the current shop's rows as the state to restore. Needs the schema owner's
 * connection (app_user cannot write snapshots) and the shop's RLS context.
 */
export async function takeDemoSnapshot(
  tx: TransactionClient,
  tenantId: string,
  now: Date,
): Promise<void> {
  const data: Partial<SnapshotTables> = {};
  for (const table of TABLES) {
    // Oldest first, so restoring replays stock and ledger entries in their real order.
    const order = table === 'sale_items' ? 'sale_id, line_no' : 'created_at, id';
    const from = Prisma.raw(
      table === 'invoice_counters'
        ? table
        : `(SELECT * FROM ${table} ORDER BY ${order}) AS ${table}`,
    );
    const rows = await tx.$queryRaw<{ row: unknown }[]>`
      SELECT to_jsonb(${Prisma.raw(table)}) AS row FROM ${from}`;
    data[table] = z.array(rowSchema).parse(rows.map((r) => r.row));
  }
  const saved = { takenAt: now, data: snapshotSchema.parse(data), lastResetAt: null };
  await tx.demoSnapshot.upsert({
    where: { tenantId },
    create: { tenantId, ...saved },
    update: saved,
  });
}

const text = (row: Row, column: string): string | null => {
  const value = row[column];
  return typeof value === 'string' ? value : null;
};

/**
 * Moves a snapshot forward by whole days, so its last day is today again and times of
 * day stay the same. Anything that would then be in the future has not happened yet and
 * is left out: the snapshot is in time order, so what remains is a consistent earlier
 * state. Only a void keeps its place, because its sale is already in the past.
 */
export function rebaseSnapshot(
  tables: SnapshotTables,
  takenAt: Date,
  now: Date,
  timeZone: string,
): SnapshotTables {
  const days = daysBetween(
    localDateTime(takenAt, timeZone).date,
    localDateTime(now, timeZone).date,
  );
  const limit = now.getTime();
  const shifted = (value: string) => Date.parse(value) + days * 86_400_000;
  const move = (row: Row): Row =>
    Object.fromEntries(
      Object.entries(row).map(([column, value]) => [
        column,
        column.endsWith('_at') && typeof value === 'string'
          ? new Date(Math.min(shifted(value), limit)).toISOString()
          : value,
      ]),
    );
  const happened = (row: Row) => {
    const at = text(row, 'created_at');
    return at !== null && shifted(at) <= limit;
  };

  const sales = tables.sales.filter(happened);
  const saleIds = new Set(sales.map((row) => text(row, 'id')));
  const duePayments = tables.due_payments.filter(happened);
  const duePaymentIds = new Set(duePayments.map((row) => text(row, 'id')));
  const ofKeptSale = (column: string) => (row: Row) => saleIds.has(text(row, column));

  return {
    categories: tables.categories.map(move),
    products: tables.products.map(move),
    customers: tables.customers.map(move),
    stock_movements: tables.stock_movements
      .filter((row) =>
        text(row, 'reference_id') === null ? happened(row) : ofKeptSale('reference_id')(row),
      )
      .map(move),
    sales: sales.map(move),
    sale_items: tables.sale_items.filter(ofKeptSale('sale_id')).map(move),
    sale_payments: tables.sale_payments.filter(ofKeptSale('sale_id')).map(move),
    due_payments: duePayments.map(move),
    customer_ledger_entries: tables.customer_ledger_entries
      .filter((row) =>
        text(row, 'sale_id') === null
          ? duePaymentIds.has(text(row, 'due_payment_id'))
          : ofKeptSale('sale_id')(row),
      )
      .map(move),
    invoice_counters: tables.invoice_counters.map((row) => ({
      ...row,
      last_value: sales.reduce((max, sale) => Math.max(max, Number(sale.invoice_no)), 0),
    })),
  };
}

export class NoDemoSnapshotError extends Error {
  constructor(tenantId: string) {
    super(`Shop ${tenantId} has no demo snapshot. Run \`pnpm demo:seed\` to create it.`);
    this.name = 'NoDemoSnapshotError';
  }
}

/**
 * A week of daily reports to look at. They count as the schedule's own runs, so a reset
 * does not make the demo owner's reports due (and emailed) all over again.
 */
export async function generateDemoReports(
  tx: TransactionClient,
  tenantId: string,
  timeZone: string,
  now: Date,
): Promise<void> {
  const today = localDateTime(now, timeZone).date;
  for (let i = DEMO_REPORT_DAYS; i >= 1; i -= 1) {
    await generateDailyReport(tx, {
      tenantId,
      date: addDays(today, -i),
      timeZone,
      now,
      scheduled: true,
    });
  }
}

/**
 * Puts the demo shop of the current RLS context back to its seeded state, in the
 * caller's transaction: visitors see the old shop or the new one, never half of it. Ids
 * are the snapshot's, so pages open during a reset keep working, and users, memberships
 * and login sessions are not touched. Returns the files that no longer belong to
 * anything, for the caller to delete after the commit.
 *
 * Runs as app_user. `app_clear_demo_shop()` refuses any shop that is not a demo shop.
 */
export async function restoreDemoShop(
  tx: TransactionClient,
  tenantId: string,
  now: Date,
): Promise<{ orphanedFiles: string[] }> {
  const snapshot = await tx.demoSnapshot.findUnique({ where: { tenantId } });
  if (!snapshot) throw new NoDemoSnapshotError(tenantId);
  const { timezone } = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { timezone: true },
  });
  const documents = await tx.document.findMany({
    where: { tenantId, storageKey: { not: null } },
    select: { storageKey: true },
  });

  await tx.$executeRaw`SELECT app_clear_demo_shop()`;

  const tables = rebaseSnapshot(
    snapshotSchema.parse(snapshot.data),
    snapshot.takenAt,
    now,
    timezone,
  );
  for (const table of TABLES) {
    const rows = tables[table];
    const [first] = rows;
    if (!first) continue;
    // Naming the columns lets later migrations add ones with defaults.
    const columns = Prisma.raw(
      Object.keys(rowSchema.parse(first))
        .map((column) => `"${column}"`)
        .join(', '),
    );
    const target = Prisma.raw(table);
    await tx.$executeRaw`
      INSERT INTO ${target} (${columns})
      SELECT ${columns} FROM jsonb_populate_recordset(NULL::${target}, ${JSON.stringify(rows)}::jsonb)`;
  }

  await generateDemoReports(tx, tenantId, timezone, now);
  await tx.demoSnapshot.update({ where: { tenantId }, data: { lastResetAt: now } });

  return { orphanedFiles: documents.flatMap((d) => (d.storageKey ? [d.storageKey] : [])) };
}
