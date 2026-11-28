import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPrismaClient,
  type PrismaClient,
  type TransactionClient,
  withDbContext,
} from '../src/index.js';
import { assertConnectedToTestDatabase } from '../src/testing.js';
import { testTargets } from './env.js';

/**
 * Customer dues enforced by the database itself (as app_user): the balance is
 * written only by the ledger trigger and always equals the ledger sum, manual
 * payments cannot overpay, a sale's due is charged and reversed exactly once,
 * online payments need a succeeded intent, and tenant isolation holds on every
 * new table, including the narrow callback lookup policy.
 */
interface Shop {
  tenantId: string;
  branchId: string;
  userId: string;
  productId: string;
  customerId: string;
}

function randomPhone(): string {
  return `+88018${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
}

function randomTranId(): string {
  return `T${randomUUID().replaceAll('-', '')}`;
}

describe('customers and dues (database level)', () => {
  let app: PrismaClient;
  let a: Shop;
  let b: Shop;
  const run = randomUUID().slice(0, 8);
  let invoice = 0;

  const ctx = (shop: Shop) => ({ tenantId: shop.tenantId, userId: shop.userId });

  async function createCustomer(shop: Shop, creditLimitPoisha: number | null = null) {
    return withDbContext(app, ctx(shop), (tx) =>
      tx.customer.create({
        data: { tenantId: shop.tenantId, name: 'Rahim', phone: randomPhone(), creditLimitPoisha },
      }),
    );
  }

  async function seedShop(label: string): Promise<Shop> {
    const shop = {
      tenantId: randomUUID(),
      branchId: randomUUID(),
      userId: randomUUID(),
      productId: randomUUID(),
      customerId: '',
    };
    await app.user.create({
      data: {
        id: shop.userId,
        name: `Owner ${label}`,
        email: `dues-${label}-${run}@test.local`,
        passwordHash: 'x',
      },
    });
    await app.tenant.create({ data: { id: shop.tenantId, name: `Dues ${label} ${run}` } });
    await withDbContext(app, ctx(shop), async (tx) => {
      await tx.branch.create({
        data: { id: shop.branchId, tenantId: shop.tenantId, name: 'Main', isDefault: true },
      });
      await tx.membership.create({
        data: { tenantId: shop.tenantId, userId: shop.userId, role: 'owner' },
      });
      await tx.product.create({
        data: {
          id: shop.productId,
          tenantId: shop.tenantId,
          name: 'Rice',
          sku: `RICE-${run.toUpperCase()}`,
          unit: 'piece',
          pricePoisha: 1000,
          costPoisha: 500,
        },
      });
    });
    shop.customerId = (await createCustomer(shop)).id;
    return shop;
  }

  /**
   * A consistent one-line sale of `total` poisha with `due` of it on the customer's
   * account. `ledger: false` leaves out the sale_due entry (to prove it is required).
   */
  async function insertDueSale(
    tx: TransactionClient,
    shop: Shop,
    customerId: string,
    total: number,
    due: number,
    options: { ledger?: boolean; customer?: boolean } = {},
  ) {
    invoice += 1;
    const sale = await tx.sale.create({
      data: {
        tenantId: shop.tenantId,
        branchId: shop.branchId,
        invoiceNo: invoice,
        cashierUserId: shop.userId,
        customerId: options.customer === false ? null : customerId,
        subtotalPoisha: total,
        lineDiscountPoisha: 0,
        saleDiscountPoisha: 0,
        taxPoisha: 0,
        totalPoisha: total,
        paidPoisha: total - due,
        duePoisha: due,
      },
    });
    await tx.saleItem.create({
      data: {
        tenantId: shop.tenantId,
        saleId: sale.id,
        lineNo: 1,
        productId: shop.productId,
        productName: 'Rice',
        productSku: 'RICE',
        unit: 'piece',
        quantity: 1,
        unitPricePoisha: total,
        grossPoisha: total,
        lineDiscountPoisha: 0,
        saleDiscountSharePoisha: 0,
        totalPoisha: total,
        taxPoisha: 0,
      },
    });
    if (total - due > 0) {
      await tx.salePayment.create({
        data: {
          tenantId: shop.tenantId,
          saleId: sale.id,
          method: 'cash',
          amountPoisha: total - due,
          tenderedPoisha: total - due,
          changePoisha: 0,
        },
      });
    }
    if (due > 0) {
      await tx.salePayment.create({
        data: { tenantId: shop.tenantId, saleId: sale.id, method: 'due', amountPoisha: due },
      });
      if (options.ledger !== false) {
        await tx.customerLedgerEntry.create({
          data: {
            tenantId: shop.tenantId,
            customerId,
            type: 'sale_due',
            amountPoisha: due,
            saleId: sale.id,
            actorUserId: shop.userId,
          },
        });
      }
    }
    return sale;
  }

  /** A manual due payment and its ledger entry. */
  async function insertPayment(
    tx: TransactionClient,
    shop: Shop,
    customerId: string,
    amount: number,
    options: { ledgerAmount?: number; ledger?: boolean } = {},
  ) {
    const payment = await tx.duePayment.create({
      data: {
        tenantId: shop.tenantId,
        customerId,
        method: 'cash',
        amountPoisha: amount,
        receivedByUserId: shop.userId,
      },
    });
    if (options.ledger !== false) {
      await tx.customerLedgerEntry.create({
        data: {
          tenantId: shop.tenantId,
          customerId,
          type: 'payment',
          amountPoisha: -(options.ledgerAmount ?? amount),
          duePaymentId: payment.id,
          actorUserId: shop.userId,
        },
      });
    }
    return payment;
  }

  async function balanceOf(shop: Shop, customerId: string) {
    return withDbContext(app, ctx(shop), async (tx) => {
      const balance = await tx.customerBalance.findUnique({ where: { customerId } });
      const sum = await tx.customerLedgerEntry.aggregate({
        where: { customerId },
        _sum: { amountPoisha: true },
      });
      return { balance: balance?.balancePoisha ?? 0, ledgerSum: sum._sum.amountPoisha ?? 0 };
    });
  }

  async function voidSale(tx: TransactionClient, shop: Shop, saleId: string) {
    await tx.sale.update({
      where: { id: saleId },
      data: {
        status: 'voided',
        voidedAt: new Date(),
        voidedByUserId: shop.userId,
        voidReason: 'Wrong item',
      },
    });
  }

  beforeAll(async () => {
    app = createPrismaClient({ connectionString: testTargets.databaseUrl, maxConnections: 8 });
    await assertConnectedToTestDatabase(app);
    a = await seedShop('a');
    b = await seedShop('b');
  });

  afterAll(async () => {
    await app.$disconnect();
  });

  it('applies ledger entries to the balance and records the running balance', async () => {
    const customer = await createCustomer(a);
    await withDbContext(app, ctx(a), (tx) => insertDueSale(tx, a, customer.id, 5000, 3000));
    await withDbContext(app, ctx(a), (tx) => insertPayment(tx, a, customer.id, 1200));
    const entries = await withDbContext(app, ctx(a), (tx) =>
      tx.customerLedgerEntry.findMany({
        where: { customerId: customer.id },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(entries.map((e) => [e.type, e.amountPoisha, e.balanceAfterPoisha])).toEqual([
      ['sale_due', 3000, 3000],
      ['payment', -1200, 1800],
    ]);
    expect(await balanceOf(a, customer.id)).toEqual({ balance: 1800, ledgerSum: 1800 });
  });

  it('ignores a balance_after supplied by the caller', async () => {
    const customer = await createCustomer(a);
    const entry = await withDbContext(app, ctx(a), async (tx) => {
      const sale = await insertDueSale(tx, a, customer.id, 1000, 1000, { ledger: false });
      return tx.customerLedgerEntry.create({
        data: {
          tenantId: a.tenantId,
          customerId: customer.id,
          type: 'sale_due',
          amountPoisha: 1000,
          balanceAfterPoisha: 999_999,
          saleId: sale.id,
          actorUserId: a.userId,
        },
      });
    });
    expect(entry.balanceAfterPoisha).toBe(1000);
  });

  it('refuses a void entry for a sale that has no due', async () => {
    const customer = await createCustomer(a);
    await expect(
      withDbContext(app, ctx(a), async (tx) => {
        const sale = await insertDueSale(tx, a, customer.id, 700, 0);
        await voidSale(tx, a, sale.id);
        await tx.customerLedgerEntry.create({
          data: {
            tenantId: a.tenantId,
            customerId: customer.id,
            type: 'sale_void',
            amountPoisha: -1,
            saleId: sale.id,
            actorUserId: a.userId,
          },
        });
      }),
    ).rejects.toThrow(/sale_ledger_inconsistent/);
  });

  it('refuses a manual payment larger than the balance', async () => {
    const customer = await createCustomer(a);
    await withDbContext(app, ctx(a), (tx) => insertDueSale(tx, a, customer.id, 1000, 500));
    await expect(
      withDbContext(app, ctx(a), (tx) => insertPayment(tx, a, customer.id, 501)),
    ).rejects.toThrow(/overpayment/);
    expect(await balanceOf(a, customer.id)).toEqual({ balance: 500, ledgerSum: 500 });
  });

  it('applies concurrent payments one at a time and never overpays', async () => {
    const customer = await createCustomer(a);
    await withDbContext(app, ctx(a), (tx) => insertDueSale(tx, a, customer.id, 1000, 1000));
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        withDbContext(app, ctx(a), (tx) => insertPayment(tx, a, customer.id, 300), {
          timeout: 15_000,
        }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    for (const r of results) {
      if (r.status === 'rejected') {
        expect(String(r.reason)).toMatch(/overpayment/);
      }
    }
    expect(await balanceOf(a, customer.id)).toEqual({ balance: 100, ledgerSum: 100 });
  });

  it('requires a customer for a due, and charges the due to the ledger at commit', async () => {
    const customer = await createCustomer(a);
    await expect(
      withDbContext(app, ctx(a), (tx) =>
        insertDueSale(tx, a, customer.id, 1000, 400, { customer: false, ledger: false }),
      ),
    ).rejects.toThrow(/sales_due_needs_customer/);
    await expect(
      withDbContext(app, ctx(a), (tx) =>
        insertDueSale(tx, a, customer.id, 1000, 400, { ledger: false }),
      ),
    ).rejects.toThrow(/sale_ledger_inconsistent/);
    expect(await balanceOf(a, customer.id)).toEqual({ balance: 0, ledgerSum: 0 });
  });

  it("refuses a sale's due charged to a different customer", async () => {
    const other = await createCustomer(a);
    const customer = await createCustomer(a);
    await expect(
      withDbContext(app, ctx(a), async (tx) => {
        const sale = await insertDueSale(tx, a, customer.id, 1000, 400, { ledger: false });
        await tx.customerLedgerEntry.create({
          data: {
            tenantId: a.tenantId,
            customerId: other.id,
            type: 'sale_due',
            amountPoisha: 400,
            saleId: sale.id,
            actorUserId: a.userId,
          },
        });
      }),
    ).rejects.toThrow(/sale_ledger_inconsistent/);
  });

  it('reverses a due exactly once when the sale is voided', async () => {
    const customer = await createCustomer(a);
    const sale = await withDbContext(app, ctx(a), (tx) =>
      insertDueSale(tx, a, customer.id, 2000, 1500),
    );
    const reversal = (tx: TransactionClient) =>
      tx.customerLedgerEntry.create({
        data: {
          tenantId: a.tenantId,
          customerId: customer.id,
          type: 'sale_void',
          amountPoisha: -1500,
          saleId: sale.id,
          actorUserId: a.userId,
        },
      });

    // Voiding without reversing the due, or reversing without voiding, is refused.
    await expect(withDbContext(app, ctx(a), (tx) => voidSale(tx, a, sale.id))).rejects.toThrow(
      /sale_ledger_inconsistent/,
    );
    await expect(withDbContext(app, ctx(a), reversal)).rejects.toThrow(/sale_ledger_inconsistent/);

    await withDbContext(app, ctx(a), async (tx) => {
      await voidSale(tx, a, sale.id);
      await reversal(tx);
    });
    expect(await balanceOf(a, customer.id)).toEqual({ balance: 0, ledgerSum: 0 });
    // A second reversal hits the unique (sale_id, type) constraint.
    await expect(withDbContext(app, ctx(a), reversal)).rejects.toThrow(/unique/i);
  });

  it('lets a void leave store credit when the due was already paid', async () => {
    const customer = await createCustomer(a);
    const sale = await withDbContext(app, ctx(a), (tx) =>
      insertDueSale(tx, a, customer.id, 800, 800),
    );
    await withDbContext(app, ctx(a), (tx) => insertPayment(tx, a, customer.id, 800));
    await withDbContext(app, ctx(a), async (tx) => {
      await voidSale(tx, a, sale.id);
      await tx.customerLedgerEntry.create({
        data: {
          tenantId: a.tenantId,
          customerId: customer.id,
          type: 'sale_void',
          amountPoisha: -800,
          saleId: sale.id,
          actorUserId: a.userId,
        },
      });
    });
    expect(await balanceOf(a, customer.id)).toEqual({ balance: -800, ledgerSum: -800 });
  });

  it('requires each due payment to have one matching ledger entry', async () => {
    const customer = await createCustomer(a);
    await withDbContext(app, ctx(a), (tx) => insertDueSale(tx, a, customer.id, 1000, 1000));
    await expect(
      withDbContext(app, ctx(a), (tx) => insertPayment(tx, a, customer.id, 300, { ledger: false })),
    ).rejects.toThrow(/due_payment_ledger_mismatch/);
    await expect(
      withDbContext(app, ctx(a), (tx) =>
        insertPayment(tx, a, customer.id, 300, { ledgerAmount: 200 }),
      ),
    ).rejects.toThrow(/due_payment_ledger_mismatch/);
    expect(await balanceOf(a, customer.id)).toEqual({ balance: 1000, ledgerSum: 1000 });
  });

  it('accepts an online payment only from a succeeded intent of the same amount', async () => {
    const customer = await createCustomer(a);
    await withDbContext(app, ctx(a), (tx) => insertDueSale(tx, a, customer.id, 1000, 1000));
    const intent = await withDbContext(app, ctx(a), (tx) =>
      tx.paymentIntent.create({
        data: {
          tenantId: a.tenantId,
          customerId: customer.id,
          provider: 'mock',
          tranId: randomTranId(),
          amountPoisha: 1200,
          gatewayUrl: 'http://localhost/pay',
          createdByUserId: a.userId,
        },
      }),
    );
    const pay = (tx: TransactionClient) =>
      tx.duePayment
        .create({
          data: {
            tenantId: a.tenantId,
            customerId: customer.id,
            method: 'online',
            amountPoisha: 1200,
            paymentIntentId: intent.id,
            receivedByUserId: a.userId,
          },
        })
        .then((p) =>
          tx.customerLedgerEntry.create({
            data: {
              tenantId: a.tenantId,
              customerId: customer.id,
              type: 'payment',
              amountPoisha: -1200,
              duePaymentId: p.id,
              allowsCredit: true,
              actorUserId: a.userId,
            },
          }),
        );

    await expect(withDbContext(app, ctx(a), pay)).rejects.toThrow(/due_payment_intent_mismatch/);
    await withDbContext(app, ctx(a), async (tx) => {
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: 'succeeded', valId: 'VAL1', completedAt: new Date() },
      });
      await pay(tx);
    });
    // Money already received may leave store credit.
    expect(await balanceOf(a, customer.id)).toEqual({ balance: -200, ledgerSum: -200 });
    // One intent pays once.
    await expect(withDbContext(app, ctx(a), pay)).rejects.toThrow(/unique/i);
    // And a succeeded intent is final.
    await expect(
      withDbContext(app, ctx(a), (tx) =>
        tx.paymentIntent.update({ where: { id: intent.id }, data: { status: 'failed' } }),
      ),
    ).rejects.toThrow(/payment_intent_final/);
  });

  it('refuses store credit from a manual payment, even if it asks for it', async () => {
    const customer = await createCustomer(a);
    await withDbContext(app, ctx(a), (tx) => insertDueSale(tx, a, customer.id, 1000, 100));
    await expect(
      withDbContext(app, ctx(a), async (tx) => {
        const p = await tx.duePayment.create({
          data: {
            tenantId: a.tenantId,
            customerId: customer.id,
            method: 'cash',
            amountPoisha: 500,
            receivedByUserId: a.userId,
          },
        });
        await tx.customerLedgerEntry.create({
          data: {
            tenantId: a.tenantId,
            customerId: customer.id,
            type: 'payment',
            amountPoisha: -500,
            duePaymentId: p.id,
            allowsCredit: true,
            actorUserId: a.userId,
          },
        });
      }),
    ).rejects.toThrow(/due_payment_ledger_mismatch/);
  });

  it('keeps balances read-only and the ledger, due payments and callbacks append-only', async () => {
    const customer = await createCustomer(a);
    await withDbContext(app, ctx(a), (tx) => insertDueSale(tx, a, customer.id, 1000, 1000));
    const denied = (fn: (tx: TransactionClient) => Promise<unknown>) =>
      expect(withDbContext(app, ctx(a), fn)).rejects.toThrow(/permission denied/i);
    const id = customer.id;
    await denied(
      (tx) =>
        tx.$executeRaw`UPDATE customer_balances SET balance_poisha = 0 WHERE customer_id = ${id}::uuid`,
    );
    await denied(
      (tx) => tx.$executeRaw`INSERT INTO customer_balances (tenant_id, customer_id, balance_poisha)
                             VALUES (${a.tenantId}::uuid, ${a.customerId}::uuid, -5)`,
    );
    await denied(
      (tx) => tx.$executeRaw`DELETE FROM customer_balances WHERE customer_id = ${id}::uuid`,
    );
    await denied(
      (tx) =>
        tx.$executeRaw`UPDATE customer_ledger_entries SET amount_poisha = 1 WHERE customer_id = ${id}::uuid`,
    );
    await denied(
      (tx) => tx.$executeRaw`DELETE FROM customer_ledger_entries WHERE customer_id = ${id}::uuid`,
    );
    await denied(
      (tx) =>
        tx.$executeRaw`UPDATE due_payments SET amount_poisha = 1 WHERE customer_id = ${id}::uuid`,
    );
    await denied((tx) => tx.$executeRaw`DELETE FROM due_payments WHERE customer_id = ${id}::uuid`);
    await denied((tx) => tx.$executeRaw`DELETE FROM customers WHERE id = ${id}::uuid`);
    await denied(
      (tx) =>
        tx.$executeRaw`UPDATE payment_intents SET amount_poisha = 1 WHERE customer_id = ${id}::uuid`,
    );
    await denied(
      (tx) => tx.$executeRaw`DELETE FROM payment_intents WHERE customer_id = ${id}::uuid`,
    );
    await denied((tx) => tx.$executeRaw`UPDATE payment_callbacks SET outcome = 'x'`);
    await denied((tx) => tx.$executeRaw`DELETE FROM payment_callbacks`);
  });

  it('keeps phone numbers normalized and unique per shop, but not across shops', async () => {
    const phone = randomPhone();
    await withDbContext(app, ctx(a), (tx) =>
      tx.customer.create({ data: { tenantId: a.tenantId, name: 'One', phone } }),
    );
    await expect(
      withDbContext(app, ctx(a), (tx) =>
        tx.customer.create({ data: { tenantId: a.tenantId, name: 'Two', phone } }),
      ),
    ).rejects.toThrow(/unique/i);
    await expect(
      withDbContext(app, ctx(b), (tx) =>
        tx.customer.create({ data: { tenantId: b.tenantId, name: 'Elsewhere', phone } }),
      ),
    ).resolves.toBeTruthy();
    await expect(
      withDbContext(app, ctx(a), (tx) =>
        tx.customer.create({ data: { tenantId: a.tenantId, name: 'Bad', phone: '01712345678' } }),
      ),
    ).rejects.toThrow(/customers_phone_e164_bd/);
  });

  it('hides every customer table from other shops and refuses cross-shop writes', async () => {
    const customer = await createCustomer(a);
    const tranId = randomTranId();
    await withDbContext(app, ctx(a), async (tx) => {
      await insertDueSale(tx, a, customer.id, 1000, 1000);
      await insertPayment(tx, a, customer.id, 100);
      const intent = await tx.paymentIntent.create({
        data: {
          tenantId: a.tenantId,
          customerId: customer.id,
          provider: 'mock',
          tranId,
          amountPoisha: 1000,
          gatewayUrl: 'http://localhost/pay',
          createdByUserId: a.userId,
        },
      });
      await tx.paymentCallback.create({
        data: {
          tenantId: a.tenantId,
          paymentIntentId: intent.id,
          kind: 'ipn',
          payload: { status: 'VALID' },
          outcome: 'test',
        },
      });
    });
    const seenByB = await withDbContext(app, ctx(b), async (tx) => ({
      customers: await tx.customer.count({ where: { id: customer.id } }),
      balances: await tx.customerBalance.count({ where: { customerId: customer.id } }),
      ledger: await tx.customerLedgerEntry.count({ where: { customerId: customer.id } }),
      payments: await tx.duePayment.count({ where: { customerId: customer.id } }),
      intents: await tx.paymentIntent.count({ where: { customerId: customer.id } }),
      callbacks: await tx.paymentCallback.count({ where: { tenantId: a.tenantId } }),
    }));
    expect(seenByB).toEqual({
      customers: 0,
      balances: 0,
      ledger: 0,
      payments: 0,
      intents: 0,
      callbacks: 0,
    });

    // B cannot change A's customer, nor charge A's customer from B's context.
    const updated = await withDbContext(app, ctx(b), (tx) =>
      tx.customer.updateMany({ where: { id: customer.id }, data: { name: 'Hacked' } }),
    );
    expect(updated.count).toBe(0);
    await expect(
      withDbContext(app, ctx(b), (tx) =>
        tx.customer.create({ data: { tenantId: a.tenantId, name: 'X', phone: randomPhone() } }),
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      withDbContext(app, ctx(b), (tx) => insertPayment(tx, b, customer.id, 100)),
    ).rejects.toThrow(/foreign key|violates/i);
  });

  it('lets a callback find exactly one intent by tran_id, read-only, and nothing else', async () => {
    const customer = await createCustomer(a);
    const tranId = randomTranId();
    const otherTranId = randomTranId();
    await withDbContext(app, ctx(a), async (tx) => {
      for (const t of [tranId, otherTranId]) {
        await tx.paymentIntent.create({
          data: {
            tenantId: a.tenantId,
            customerId: customer.id,
            provider: 'mock',
            tranId: t,
            amountPoisha: 1000,
            gatewayUrl: 'http://localhost/pay',
            createdByUserId: a.userId,
          },
        });
      }
    });
    const seen = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.payment_tran_id', ${tranId}, true)`;
      return {
        intents: await tx.paymentIntent.findMany({ select: { tranId: true, tenantId: true } }),
        customers: await tx.customer.count(),
        updated:
          await tx.$executeRaw`UPDATE payment_intents SET status = 'failed', completed_at = now()
                                      WHERE tran_id = ${tranId}`,
      };
    });
    expect(seen).toEqual({
      intents: [{ tranId, tenantId: a.tenantId }],
      customers: 0,
      updated: 0,
    });
    // Without the setting nothing is visible.
    expect(await app.paymentIntent.count()).toBe(0);
  });
});
