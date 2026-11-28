import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Prisma, type PrismaClient, type TransactionClient, withDbContext } from '@dokanflow/db';
import {
  calculateSale,
  createCustomerRequestSchema,
  createProductRequestSchema,
  createSaleRequestSchema,
  createStaffRequestSchema,
  DEMO_ACCOUNT,
  registerRequestSchema,
  type SalePaymentPart,
  type SalePaymentRequest,
} from '@dokanflow/shared';
import type { AuthContext } from '../auth/auth-context.js';
import type { AuthService } from '../auth/auth.service.js';
import type { CategoriesService } from '../catalog/categories.service.js';
import type { ProductsService } from '../catalog/products.service.js';
import type { CustomersService } from '../customers/customers.service.js';
import type { PrismaService } from '../infra/prisma.service.js';
import type { StockService } from '../inventory/stock.service.js';
import type { SalesService } from '../sales/sales.service.js';
import type { StaffService } from '../staff/staff.service.js';
import type { TenantsService } from '../tenants/tenants.service.js';
import {
  buildDemoPlan,
  DEMO_CATEGORIES,
  DEMO_CUSTOMERS,
  DEMO_DAYS,
  DEMO_PRODUCTS,
  type DemoCustomer,
  type DemoProduct,
  type DemoSale,
  seededRandom,
  tenderFor,
} from './demo-plan.js';

export interface DemoServices {
  prisma: PrismaService;
  auth: AuthService;
  tenants: TenantsService;
  staff: StaffService;
  categories: CategoriesService;
  products: ProductsService;
  stock: StockService;
  customers: CustomersService;
  sales: SalesService;
}

/** When each created row really happened, applied by `backdate` with the owner role. */
interface Timeline {
  sales: Map<string, Date>;
  movements: Map<string, Date>;
  duePayments: Map<string, Date>;
}

const DHAKA_OFFSET_MINUTES = 6 * 60;
const MINUTE = 60_000;

/** Midnight in Asia/Dhaka (UTC+6, no daylight saving), `daysAgo` days before `now`. */
export function dhakaMidnight(now: Date, daysAgo: number): Date {
  const local = new Date(now.getTime() + DHAKA_OFFSET_MINUTES * MINUTE);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - DHAKA_OFFSET_MINUTES * MINUTE - daysAgo * 86_400_000);
}

const temporaryPassword = () => randomBytes(18).toString('base64url');

/**
 * Builds the public demo shop through the real services (validation, locking,
 * idempotency keys and every database trigger apply), then moves the timestamps
 * back across the last 30 days with the schema-owner connection, and finally marks
 * the account as the demo account.
 */
export class DemoSeeder {
  private readonly logger = new Logger(DemoSeeder.name);
  private readonly random = seededRandom(7);

  constructor(
    private readonly services: DemoServices,
    /** Schema-owner connection: the only way to set past timestamps and the demo flag. */
    private readonly owner: PrismaClient,
    private readonly now: Date = new Date(),
  ) {}

  async run(): Promise<'created' | 'exists'> {
    const existing = await this.services.prisma.client.user.findUnique({
      where: { email: DEMO_ACCOUNT.email },
      select: { isDemo: true },
    });
    if (existing?.isDemo) return 'exists';
    if (existing) {
      // The flag is set last, so an unflagged account means an earlier run failed.
      throw new Error(
        `${DEMO_ACCOUNT.email} exists but is not a finished demo account (an earlier seed ` +
          'failed). Reset the database, or rename that account and its demo staff, then retry.',
      );
    }

    const windowStart = dhakaMidnight(this.now, DEMO_DAYS - 1);
    const todayMinutes = Math.floor(
      (this.now.getTime() - dhakaMidnight(this.now, 0).getTime()) / MINUTE,
    );
    const at = (minutes: number) => new Date(windowStart.getTime() + minutes * MINUTE);

    // 1. The owner, the main shop and a second, smaller shop.
    const issued = await this.services.auth.register(
      registerRequestSchema.parse({
        businessName: DEMO_ACCOUNT.shopName,
        name: DEMO_ACCOUNT.name,
        email: DEMO_ACCOUNT.email,
        password: DEMO_ACCOUNT.password,
      }),
      { userAgent: 'demo-seed', ip: null },
    );
    const owner = this.context(issued.body.session.user.id, issued.body.session.tenant.id, 'owner');
    const second = await this.services.tenants.create(owner, {
      businessName: DEMO_ACCOUNT.secondShopName,
    });
    const ownerInSecond = this.context(owner.userId, second.tenantId, 'owner');

    // 2. Staff for the main shop. Their temporary passwords are random and discarded.
    const manager = await this.services.staff.create(
      owner,
      createStaffRequestSchema.parse({
        role: 'manager',
        name: 'Tanvir Hasan',
        email: 'manager.demo@example.com',
        temporaryPassword: temporaryPassword(),
      }),
    );
    const cashier = await this.services.staff.create(
      owner,
      createStaffRequestSchema.parse({
        role: 'cashier',
        name: 'Sumaiya Khatun',
        phone: '01711000222',
        temporaryPassword: temporaryPassword(),
      }),
    );
    const tills = [
      this.context(cashier.userId, owner.tenantId, 'cashier'),
      this.context(cashier.userId, owner.tenantId, 'cashier'),
      this.context(manager.userId, owner.tenantId, 'manager'),
      owner,
    ];

    const main = await this.trade(owner, tills, {
      products: DEMO_PRODUCTS,
      customers: DEMO_CUSTOMERS,
      salesPerDay: [8, 16],
      todayMinutes,
      at,
    });
    const mini = await this.trade(ownerInSecond, [ownerInSecond], {
      products: DEMO_PRODUCTS.filter((p) => p.weight >= 5).map((p) => ({
        ...p,
        openingStock: Math.round(p.openingStock / 3),
        restock: 0,
      })),
      customers: [],
      salesPerDay: [2, 5],
      todayMinutes,
      at,
    });

    // 3. Past timestamps, then the demo flag.
    const setupTime = new Date(windowStart.getTime() - 2 * 86_400_000);
    await this.backdate(owner, main, setupTime);
    await this.backdate(ownerInSecond, mini, setupTime);
    await this.owner.user.updateMany({
      where: { id: { in: [owner.userId, manager.userId, cashier.userId] } },
      data: { createdAt: setupTime },
    });
    await this.owner.user.update({ where: { id: owner.userId }, data: { isDemo: true } });

    // 4. One sale from yesterday was returned this morning.
    const yesterday = dhakaMidnight(this.now, 1);
    const returned = [...main.sales.entries()]
      .filter(([, when]) => when >= yesterday && when < dhakaMidnight(this.now, 0))
      .at(-3);
    if (returned) {
      await this.services.sales.void(owner, returned[0], {
        reason: 'Customer returned the items unopened',
      });
    }

    this.logger.log(
      `Demo shop created: ${String(main.sales.size)} sales, ${String(main.duePayments.size)} due collections`,
    );
    return 'created';
  }

  private context(userId: string, tenantId: string, role: AuthContext['role']): AuthContext {
    return {
      userId,
      tenantId,
      role,
      sessionId: randomUUID(),
      mustChangePassword: false,
      isDemo: false,
    };
  }

  /** Catalogue, customers and 30 days of sales, restocks and due collections. */
  private async trade(
    owner: AuthContext,
    tills: readonly AuthContext[],
    options: {
      products: readonly DemoProduct[];
      customers: readonly DemoCustomer[];
      salesPerDay: readonly [number, number];
      todayMinutes: number;
      at: (minutes: number) => Date;
    },
  ): Promise<Timeline> {
    const { services } = this;
    const timeline: Timeline = { sales: new Map(), movements: new Map(), duePayments: new Map() };
    const opening = options.at(-60 * 14);

    const categoryIds = new Map<string, string>();
    for (const name of DEMO_CATEGORIES) {
      if (!options.products.some((p) => p.category === name)) continue;
      const category = await services.categories.create(owner, { name });
      categoryIds.set(name, category.id);
    }

    const productIds = new Map<string, string>();
    for (const p of options.products) {
      const product = await services.products.create(
        owner,
        createProductRequestSchema.parse({
          name: p.name,
          sku: p.sku,
          barcode: p.barcode,
          categoryId: categoryIds.get(p.category) ?? null,
          unit: p.unit,
          pricePoisha: p.pricePoisha,
          costPoisha: p.costPoisha,
          vatRateBp: p.vatRateBp,
          lowStockThreshold: p.lowStockThreshold,
        }),
      );
      productIds.set(p.key, product.id);
      const stocked = await services.stock.stockIn(owner, product.id, randomUUID(), {
        quantity: p.openingStock,
        note: 'Opening stock',
      });
      timeline.movements.set(stocked.response.movement.id, opening);
    }

    const customerIds = new Map<string, string>();
    for (const c of options.customers) {
      const customer = await services.customers.create(
        owner,
        createCustomerRequestSchema.parse({
          name: c.name,
          phone: c.phone,
          address: c.address,
          creditLimitPoisha: c.creditLimitPoisha,
        }),
      );
      customerIds.set(c.key, customer.id);
    }

    const plan = buildDemoPlan({
      products: options.products,
      customers: options.customers,
      salesPerDay: options.salesPerDay,
      todayMinutes: options.todayMinutes,
    });
    const byKey = new Map(options.products.map((p) => [p.key, p]));

    for (const [index, event] of plan.entries()) {
      const when = options.at(event.at);
      if (event.kind === 'restock') {
        for (const p of options.products) {
          const id = productIds.get(p.key);
          if (p.restock <= 0 || !id) continue;
          const stocked = await services.stock.stockIn(owner, id, randomUUID(), {
            quantity: p.restock,
            note: 'Weekly delivery from the wholesaler',
          });
          timeline.movements.set(stocked.response.movement.id, when);
        }
      } else if (event.kind === 'collection') {
        const customerId = customerIds.get(event.customer);
        if (!customerId) continue;
        const collected = await services.customers.collect(owner, customerId, randomUUID(), {
          method: event.method,
          amountPoisha: event.amountPoisha,
          reference: event.method === 'mobile_wallet' ? this.walletReference() : null,
        });
        timeline.duePayments.set(collected.response.payment.id, when);
      } else {
        const till = tills[index % tills.length] ?? owner;
        const request = this.saleRequest(event, byKey, productIds, customerIds);
        const { sale } = await services.sales.create(till, randomUUID(), request);
        timeline.sales.set(sale.id, when);
      }
    }
    return timeline;
  }

  private saleRequest(
    event: DemoSale,
    products: ReadonlyMap<string, DemoProduct>,
    productIds: ReadonlyMap<string, string>,
    customerIds: ReadonlyMap<string, string>,
  ) {
    const lines = event.lines.map((l) => {
      const product = products.get(l.product);
      const id = productIds.get(l.product);
      if (!product || !id) throw new Error(`Unknown demo product ${l.product}`);
      return { product, id, quantity: l.quantity };
    });
    const calculation = calculateSale(
      lines.map((l) => ({
        unit: l.product.unit,
        quantity: l.quantity,
        unitPricePoisha: l.product.pricePoisha,
        vatRateBp: l.product.vatRateBp,
        discount: null,
      })),
      null,
    );
    if (!calculation.ok) throw new Error('Demo sale does not add up');
    const total = calculation.totals.totalPoisha;

    let payment: SalePaymentRequest | undefined;
    let payments: SalePaymentPart[] | undefined;
    switch (event.payment.method) {
      case 'cash':
        payment = { method: 'cash', tenderedPoisha: tenderFor(total, this.random) };
        break;
      case 'card':
        payment = { method: 'card', reference: null };
        break;
      case 'mobile_wallet':
        payment = { method: 'mobile_wallet', reference: this.walletReference() };
        break;
      case 'due':
        payment = { method: 'due' };
        break;
      case 'cash_and_due': {
        const cash = total - event.payment.duePoisha;
        payments = [
          { method: 'cash', amountPoisha: cash, tenderedPoisha: tenderFor(cash, this.random) },
          { method: 'due', amountPoisha: event.payment.duePoisha },
        ];
        break;
      }
    }

    return createSaleRequestSchema.parse({
      lines: lines.map((l) => ({ productId: l.id, quantity: l.quantity })),
      customerId: event.customer ? (customerIds.get(event.customer) ?? null) : null,
      payment,
      payments,
      expectedTotalPoisha: total,
    });
  }

  /** A bKash-style transaction id, e.g. "BKA7Q2M9XD". */
  private walletReference(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let id = 'BK';
    for (let i = 0; i < 8; i += 1) {
      id += alphabet[Math.floor(this.random() * alphabet.length)] ?? 'X';
    }
    return id;
  }

  /**
   * Moves timestamps into the past. Runs as the schema owner inside the shop's RLS
   * context (FORCE ROW LEVEL SECURITY applies to the owner too). Only `created_at`
   * columns change: totals, stock and balances are untouched, so every invariant the
   * triggers checked still holds.
   */
  private async backdate(auth: AuthContext, timeline: Timeline, setupTime: Date): Promise<void> {
    await withDbContext(this.owner, auth, async (tx) => {
      const tenant = auth.tenantId;
      await this.setTimes(tx, 'sales', timeline.sales);
      await tx.$executeRaw`
        UPDATE sale_payments p SET created_at = s.created_at
        FROM sales s WHERE p.sale_id = s.id AND s.tenant_id = ${tenant}::uuid`;
      await tx.$executeRaw`
        UPDATE stock_movements m SET created_at = s.created_at
        FROM sales s WHERE m.reference_id = s.id AND s.tenant_id = ${tenant}::uuid`;
      await tx.$executeRaw`
        UPDATE customer_ledger_entries l SET created_at = s.created_at
        FROM sales s WHERE l.sale_id = s.id AND s.tenant_id = ${tenant}::uuid`;
      await this.setTimes(tx, 'stock_movements', timeline.movements);
      await this.setTimes(tx, 'due_payments', timeline.duePayments);
      await tx.$executeRaw`
        UPDATE customer_ledger_entries l SET created_at = d.created_at
        FROM due_payments d WHERE l.due_payment_id = d.id AND d.tenant_id = ${tenant}::uuid`;
      for (const table of ['products', 'categories', 'customers', 'branches', 'memberships']) {
        await tx.$executeRawUnsafe(
          `UPDATE ${table} SET created_at = $1 WHERE tenant_id = $2::uuid`,
          setupTime,
          tenant,
        );
      }
      await tx.$executeRaw`UPDATE tenants SET created_at = ${setupTime} WHERE id = ${tenant}::uuid`;
    });
  }

  private async setTimes(
    tx: TransactionClient,
    table: 'sales' | 'stock_movements' | 'due_payments',
    times: ReadonlyMap<string, Date>,
  ): Promise<void> {
    const rows = [...times.entries()];
    for (let i = 0; i < rows.length; i += 500) {
      const values = Prisma.join(
        rows.slice(i, i + 500).map(([id, when]) => Prisma.sql`(${id}::uuid, ${when}::timestamptz)`),
      );
      await tx.$executeRaw`
        UPDATE ${Prisma.raw(table)} AS t SET created_at = v.created_at
        FROM (VALUES ${values}) AS v(id, created_at) WHERE t.id = v.id`;
    }
  }
}
