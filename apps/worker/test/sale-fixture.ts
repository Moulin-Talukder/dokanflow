import type { Sale } from '@dokanflow/shared';

/** A sale with one of everything an invoice can show. Used by tests only. */
export function exampleSale(overrides: Partial<Sale> = {}): Sale {
  const person = { id: '6a1d2c3b-4e5f-4a7b-8c9d-0e1f2a3b4c5d', name: 'Nusrat Jahan' };
  const line = (
    lineNo: number,
    productName: string,
    rest: Partial<Sale['lines'][number]>,
  ): Sale['lines'][number] => ({
    lineNo,
    productId: '0b6f1c8e-9a1d-4a53-8f0e-5e2b4d3c2a10',
    productName,
    productSku: `SKU-${String(lineNo)}`,
    unit: 'piece',
    quantity: 1,
    unitPricePoisha: 10_000,
    grossPoisha: 10_000,
    discount: null,
    lineDiscountPoisha: 0,
    saleDiscountSharePoisha: 0,
    totalPoisha: 10_000,
    vatRateBp: null,
    taxPoisha: 0,
    ...rest,
  });
  return {
    id: '2b6f1c8e-9a1d-4a53-8f0e-5e2b4d3c2a10',
    invoiceNo: 245,
    invoiceNumber: 'INV-000245',
    status: 'completed',
    cashier: person,
    totalPoisha: 106_010,
    itemCount: 3,
    createdAt: '2026-12-10T18:30:00.000Z',
    shopName: 'রহমান স্টোর · Rahman Store',
    subtotalPoisha: 118_900,
    lineDiscountPoisha: 7_890,
    saleDiscount: { type: 'amount', amountPoisha: 5_000 },
    saleDiscountPoisha: 5_000,
    discountPoisha: 12_890,
    taxPoisha: 2_721,
    paidPoisha: 80_000,
    duePoisha: 26_010,
    lines: [
      line(1, 'মিনিকেট চাল Miniket Rice', {
        unit: 'gram',
        quantity: 10_500,
        unitPricePoisha: 7_514,
        grossPoisha: 78_897,
        discount: { type: 'percent', percentBp: 1_000 },
        lineDiscountPoisha: 7_890,
      }),
      line(2, 'Teer Soybean Oil 1 L', {
        quantity: 2,
        unitPricePoisha: 19_500,
        grossPoisha: 39_000,
      }),
      line(3, 'Olympic Energy Plus Biscuit', { unitPricePoisha: 1_003, grossPoisha: 1_003 }),
    ],
    payments: [
      {
        method: 'cash',
        amountPoisha: 50_000,
        tenderedPoisha: 100_000,
        changePoisha: 50_000,
        reference: null,
      },
      {
        method: 'mobile_wallet',
        amountPoisha: 30_000,
        tenderedPoisha: null,
        changePoisha: null,
        reference: 'BKA7Q2M9XD',
      },
      {
        method: 'due',
        amountPoisha: 26_010,
        tenderedPoisha: null,
        changePoisha: null,
        reference: null,
      },
    ],
    customer: {
      id: '3b6f1c8e-9a1d-4a53-8f0e-5e2b4d3c2a10',
      name: 'আব্দুল করিম',
      phone: '+8801712345678',
    },
    creditOverride: null,
    void: null,
    ...overrides,
  };
}
