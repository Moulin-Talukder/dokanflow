import type { Prisma, TransactionClient } from '@dokanflow/db';
import { type Discount, formatInvoiceNumber, type Sale } from '@dokanflow/shared';

function discountFromColumns(
  type: 'amount' | 'percent' | null,
  value: number | null,
): Discount | null {
  if (type === null || value === null) return null;
  return type === 'amount' ? { type, amountPoisha: value } : { type, percentBp: value };
}

const saleInclude = {
  cashier: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
  customer: { select: { id: true, name: true, phone: true } },
  creditOverrideBy: { select: { id: true, name: true } },
  items: { orderBy: { lineNo: 'asc' } },
  payments: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.SaleInclude;

type SaleWithRelations = Prisma.SaleGetPayload<{ include: typeof saleInclude }>;

/**
 * A sale as every reader sees it: the API's responses and the invoice PDF. Runs in the
 * caller's RLS context, so a sale of another shop is simply not found.
 */
export async function loadSale(
  tx: TransactionClient,
  tenantId: string,
  saleId: string,
): Promise<Sale | null> {
  const sale = await tx.sale.findUnique({
    where: { id: saleId, tenantId },
    include: saleInclude,
  });
  if (!sale) return null;
  const tenant = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { name: true },
  });
  return toSale(sale, tenant.name);
}

function toSale(sale: SaleWithRelations, shopName: string): Sale {
  return {
    id: sale.id,
    invoiceNo: sale.invoiceNo,
    invoiceNumber: formatInvoiceNumber(sale.invoiceNo),
    status: sale.status,
    cashier: sale.cashier,
    totalPoisha: sale.totalPoisha,
    itemCount: sale.items.length,
    createdAt: sale.createdAt.toISOString(),
    shopName,
    subtotalPoisha: sale.subtotalPoisha,
    lineDiscountPoisha: sale.lineDiscountPoisha,
    saleDiscount: discountFromColumns(sale.saleDiscountType, sale.saleDiscountValue),
    saleDiscountPoisha: sale.saleDiscountPoisha,
    discountPoisha: sale.lineDiscountPoisha + sale.saleDiscountPoisha,
    taxPoisha: sale.taxPoisha,
    paidPoisha: sale.paidPoisha,
    duePoisha: sale.duePoisha,
    lines: sale.items.map((item) => ({
      lineNo: item.lineNo,
      productId: item.productId,
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
      quantity: item.quantity,
      unitPricePoisha: item.unitPricePoisha,
      grossPoisha: item.grossPoisha,
      discount: discountFromColumns(item.discountType, item.discountValue),
      lineDiscountPoisha: item.lineDiscountPoisha,
      saleDiscountSharePoisha: item.saleDiscountSharePoisha,
      totalPoisha: item.totalPoisha,
      vatRateBp: item.vatRateBp,
      taxPoisha: item.taxPoisha,
    })),
    payments: sale.payments.map((p) => ({
      method: p.method,
      amountPoisha: p.amountPoisha,
      tenderedPoisha: p.tenderedPoisha,
      changePoisha: p.changePoisha,
      reference: p.reference,
    })),
    customer: sale.customer,
    creditOverride:
      sale.creditOverrideBy && sale.creditOverrideReason
        ? { by: sale.creditOverrideBy, reason: sale.creditOverrideReason }
        : null,
    void:
      sale.status === 'voided' && sale.voidedAt && sale.voidedBy && sale.voidReason
        ? { at: sale.voidedAt.toISOString(), by: sale.voidedBy, reason: sale.voidReason }
        : null,
  };
}
