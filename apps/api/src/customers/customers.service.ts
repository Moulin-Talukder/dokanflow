import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type TransactionClient, withDbContext } from '@dokanflow/db';
import {
  type CollectDueRequest,
  type CollectDueResponse,
  type CreateCustomerRequest,
  type Customer,
  type CustomerListQuery,
  type CustomerListResponse,
  type DuePayment,
  type DuesListResponse,
  type DuesQuery,
  formatInvoiceNumber,
  formatPoisha,
  hasPermission,
  type LedgerEntry,
  type LedgerListQuery,
  type LedgerListResponse,
  maxCollectablePoisha,
  normalizeBdPhone,
  type Statement,
  type StatementQuery,
  type UpdateCustomerRequest,
} from '@dokanflow/shared';
import type { AuthContext } from '../auth/auth-context.js';
import { ApiHttpException } from '../common/api-http.exception.js';
import { claimIdempotencyKey, completeIdempotencyKey, requestHash } from '../common/idempotency.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { PrismaService } from '../infra/prisma.service.js';
import { mapInventoryDbError } from '../inventory/db-errors.js';

const customerSelect = {
  id: true,
  name: true,
  phone: true,
  address: true,
  creditLimitPoisha: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  balance: { select: { balancePoisha: true } },
} satisfies Prisma.CustomerSelect;

type CustomerRow = Prisma.CustomerGetPayload<{ select: typeof customerSelect }>;

export function toCustomer(row: CustomerRow): Customer {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    address: row.address,
    creditLimitPoisha: row.creditLimitPoisha,
    balancePoisha: row.balance?.balancePoisha ?? 0,
    archived: row.archivedAt !== null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const ledgerSelect = {
  id: true,
  type: true,
  amountPoisha: true,
  balanceAfterPoisha: true,
  note: true,
  createdAt: true,
  sale: { select: { id: true, invoiceNo: true } },
  duePayment: { select: { id: true, method: true, reference: true } },
  actor: { select: { id: true, name: true } },
} satisfies Prisma.CustomerLedgerEntrySelect;

type LedgerRow = Prisma.CustomerLedgerEntryGetPayload<{ select: typeof ledgerSelect }>;

function toLedgerEntry(row: LedgerRow): LedgerEntry {
  return {
    id: row.id,
    type: row.type,
    amountPoisha: row.amountPoisha,
    balanceAfterPoisha: row.balanceAfterPoisha,
    sale: row.sale
      ? { id: row.sale.id, invoiceNumber: formatInvoiceNumber(row.sale.invoiceNo) }
      : null,
    payment: row.duePayment,
    note: row.note,
    actor: row.actor,
    createdAt: row.createdAt.toISOString(),
  };
}

const duePaymentSelect = {
  id: true,
  method: true,
  amountPoisha: true,
  reference: true,
  createdAt: true,
  receivedBy: { select: { id: true, name: true } },
} satisfies Prisma.DuePaymentSelect;

type DuePaymentRow = Prisma.DuePaymentGetPayload<{ select: typeof duePaymentSelect }>;

export function toDuePayment(row: DuePaymentRow): DuePayment {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/** Asia/Dhaka is UTC+6 all year (no daylight saving), so a calendar day is exact. */
function dhakaDayStart(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00+06:00`);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The digits a phone search should match inside the stored +8801XXXXXXXXX form:
 * "01712", "+8801712" and "1712" all become "1712". Null if there are too few
 * digits to be a phone search.
 */
export function phoneSearchFragment(search: string): string | null {
  if (!/^[\d\s+()-]+$/.test(search)) return null;
  const digits = search.replace(/\D/g, '');
  const core = digits.replace(/^(?:00)?880/, '').replace(/^0/, '');
  return core.length >= 3 ? core : null;
}

export interface CollectDueResult {
  response: CollectDueResponse;
  replayed: boolean;
}

/**
 * Customers and their dues. A balance is never written here: it changes only by
 * inserting ledger entries, which the database trigger applies to
 * customer_balances (read-only for app_user).
 */
@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: AuthContext, query: CustomerListQuery): Promise<CustomerListResponse> {
    const or: Prisma.CustomerWhereInput[] = [];
    if (query.search) {
      or.push({ name: { contains: query.search, mode: 'insensitive' } });
      const normalized = normalizeBdPhone(query.search);
      const fragment = phoneSearchFragment(query.search);
      if (normalized) or.push({ phone: normalized });
      else if (fragment) or.push({ phone: { contains: fragment } });
    }
    const where: Prisma.CustomerWhereInput = {
      tenantId: auth.tenantId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(or.length > 0 ? { OR: or } : {}),
    };
    return withDbContext(this.prisma.client, auth, async (tx) => {
      const [rows, total] = [
        await tx.customer.findMany({
          where,
          select: customerSelect,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: query.pageSize,
          skip: (query.page - 1) * query.pageSize,
        }),
        await tx.customer.count({ where }),
      ];
      return { items: rows.map(toCustomer), page: query.page, pageSize: query.pageSize, total };
    });
  }

  async get(auth: AuthContext, customerId: string): Promise<Customer> {
    return withDbContext(this.prisma.client, auth, (tx) => this.load(tx, customerId));
  }

  /** Cashiers may create customers, but only owners and managers set a credit limit. */
  async create(auth: AuthContext, input: CreateCustomerRequest): Promise<Customer> {
    if (input.creditLimitPoisha !== null) this.assertMaySetCreditLimit(auth);
    try {
      return await withDbContext(this.prisma.client, auth, async (tx) => {
        const created = await tx.customer.create({
          data: { tenantId: auth.tenantId, ...input },
          select: { id: true },
        });
        return this.load(tx, created.id);
      });
    } catch (error) {
      throw this.mapWriteError(error);
    }
  }

  async update(
    auth: AuthContext,
    customerId: string,
    input: UpdateCustomerRequest,
  ): Promise<Customer> {
    const { archived, ...fields } = input;
    if (fields.creditLimitPoisha !== undefined) this.assertMaySetCreditLimit(auth);
    try {
      return await withDbContext(this.prisma.client, auth, async (tx) => {
        const updated = await tx.customer.updateMany({
          where: { id: customerId },
          data: {
            ...fields,
            ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }),
          },
        });
        if (updated.count === 0) throw new NotFoundException('Customer not found');
        return this.load(tx, customerId);
      });
    } catch (error) {
      throw this.mapWriteError(error);
    }
  }

  /** Newest first, with the running balance after each entry. */
  async ledger(
    auth: AuthContext,
    customerId: string,
    query: LedgerListQuery,
  ): Promise<LedgerListResponse> {
    return withDbContext(this.prisma.client, auth, async (tx) => {
      await this.load(tx, customerId);
      const where = { customerId };
      const [rows, total] = [
        await tx.customerLedgerEntry.findMany({
          where,
          select: ledgerSelect,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: query.pageSize,
          skip: (query.page - 1) * query.pageSize,
        }),
        await tx.customerLedgerEntry.count({ where }),
      ];
      return { items: rows.map(toLedgerEntry), page: query.page, pageSize: query.pageSize, total };
    });
  }

  /**
   * Everything between two calendar days (Asia/Dhaka, inclusive), oldest first,
   * with the opening balance (the ledger sum before the first day) and the closing
   * balance. Charges are what was added, credits what was taken off.
   */
  async statement(
    auth: AuthContext,
    customerId: string,
    query: StatementQuery,
  ): Promise<Statement> {
    const start = dhakaDayStart(query.from);
    const end = new Date(dhakaDayStart(query.to).getTime() + DAY_MS);
    return withDbContext(this.prisma.client, auth, async (tx) => {
      const customer = await this.load(tx, customerId);
      const [opening, rows, tenant] = [
        await tx.customerLedgerEntry.aggregate({
          where: { customerId, createdAt: { lt: start } },
          _sum: { amountPoisha: true },
        }),
        await tx.customerLedgerEntry.findMany({
          where: { customerId, createdAt: { gte: start, lt: end } },
          select: ledgerSelect,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 5_000,
        }),
        await tx.tenant.findUniqueOrThrow({ where: { id: auth.tenantId }, select: { name: true } }),
      ];
      const openingBalancePoisha = opening._sum.amountPoisha ?? 0;
      const chargesPoisha = rows
        .filter((r) => r.amountPoisha > 0)
        .reduce((sum, r) => sum + r.amountPoisha, 0);
      const creditsPoisha = rows
        .filter((r) => r.amountPoisha < 0)
        .reduce((sum, r) => sum - r.amountPoisha, 0);
      return {
        shopName: tenant.name,
        customer,
        from: query.from,
        to: query.to,
        openingBalancePoisha,
        chargesPoisha,
        creditsPoisha,
        closingBalancePoisha: openingBalancePoisha + chargesPoisha - creditsPoisha,
        entries: rows.map(toLedgerEntry),
      };
    });
  }

  /** Customers who owe money, largest balance first. Archived customers still owe. */
  async dues(auth: AuthContext, query: DuesQuery): Promise<DuesListResponse> {
    return withDbContext(this.prisma.client, auth, async (tx) => {
      const where = { balancePoisha: { gt: 0 } };
      const [rows, total, sum] = [
        await tx.customerBalance.findMany({
          where,
          select: { customer: { select: customerSelect } },
          orderBy: [{ balancePoisha: 'desc' }, { customerId: 'asc' }],
          take: query.pageSize,
          skip: (query.page - 1) * query.pageSize,
        }),
        await tx.customerBalance.count({ where }),
        await tx.customerBalance.aggregate({ where, _sum: { balancePoisha: true } }),
      ];
      return {
        items: rows.map((r) => toCustomer(r.customer)),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalOutstandingPoisha: sum._sum.balancePoisha ?? 0,
      };
    });
  }

  /**
   * Collects a due at the counter, in full or in part. Idempotent by key: a retry
   * never records the payment twice. The customer row is locked, so concurrent
   * collections are checked against the balance one at a time; the ledger trigger
   * refuses an overpayment even if that check were bypassed.
   */
  async collect(
    auth: AuthContext,
    customerId: string,
    idempotencyKey: string,
    input: CollectDueRequest,
  ): Promise<CollectDueResult> {
    try {
      return await withDbContext(this.prisma.client, auth, async (tx) => {
        const claim = await claimIdempotencyKey(
          tx,
          auth.tenantId,
          'due-payment',
          idempotencyKey,
          requestHash({ customerId, body: input }),
        );
        if (claim.status === 'replay') {
          const payment = await tx.duePayment.findUniqueOrThrow({
            where: { id: claim.resourceId },
            select: duePaymentSelect,
          });
          return {
            response: {
              payment: toDuePayment(payment),
              balancePoisha: await this.balance(tx, customerId),
            },
            replayed: true,
          };
        }

        const [customer] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM customers
          WHERE tenant_id = ${auth.tenantId}::uuid AND id = ${customerId}::uuid
          FOR NO KEY UPDATE`;
        if (!customer) throw new NotFoundException('Customer not found');
        const balance = await this.balance(tx, customerId);
        if (input.amountPoisha > maxCollectablePoisha(balance)) {
          throw new ApiHttpException(
            409,
            'OVERPAYMENT',
            balance > 0
              ? `The customer owes only ${formatPoisha(balance)}`
              : 'The customer owes nothing',
            [{ path: 'amountPoisha', message: 'This is more than the customer owes' }],
          );
        }

        const payment = await tx.duePayment.create({
          data: {
            tenantId: auth.tenantId,
            customerId,
            method: input.method,
            amountPoisha: input.amountPoisha,
            reference: input.method === 'cash' ? null : input.reference,
            receivedByUserId: auth.userId,
          },
          select: duePaymentSelect,
        });
        const entry = await tx.customerLedgerEntry.create({
          data: {
            tenantId: auth.tenantId,
            customerId,
            type: 'payment',
            amountPoisha: -input.amountPoisha,
            duePaymentId: payment.id,
            actorUserId: auth.userId,
          },
          select: { balanceAfterPoisha: true },
        });
        await completeIdempotencyKey(tx, auth.tenantId, 'due-payment', idempotencyKey, payment.id);
        return {
          response: { payment: toDuePayment(payment), balancePoisha: entry.balanceAfterPoisha },
          replayed: false,
        };
      });
    } catch (error) {
      if (error instanceof Error && 'getStatus' in error) throw error;
      mapInventoryDbError(error);
    }
  }

  private async balance(tx: TransactionClient, customerId: string): Promise<number> {
    const row = await tx.customerBalance.findUnique({
      where: { customerId },
      select: { balancePoisha: true },
    });
    return row?.balancePoisha ?? 0;
  }

  private async load(tx: TransactionClient, customerId: string): Promise<Customer> {
    const row = await tx.customer.findUnique({ where: { id: customerId }, select: customerSelect });
    if (!row) throw new NotFoundException('Customer not found');
    return toCustomer(row);
  }

  private assertMaySetCreditLimit(auth: AuthContext): void {
    if (!hasPermission(auth.role, 'customer:credit-limit')) {
      throw new ApiHttpException(
        403,
        'FORBIDDEN',
        'Only an owner or manager can set a credit limit',
      );
    }
  }

  private mapWriteError(error: unknown): unknown {
    if (isUniqueViolation(error)) {
      return new ConflictException('A customer with this phone number already exists');
    }
    return error;
  }
}
