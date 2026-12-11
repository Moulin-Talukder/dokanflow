import {
  discountToInput,
  type DocumentFormat,
  formatDisplayQuantity,
  formatPoisha,
  type ProductUnit,
  type Sale,
} from '@dokanflow/shared';
import PDFDocument from 'pdfkit';
import { type TextStyle, Typesetter } from './typesetter.js';

/** The same words as the web invoice (apps/web, invoice.* and sale.* messages). */
const LABELS = {
  invoice: 'Invoice',
  date: 'Date',
  cashier: 'Cashier',
  item: 'Item',
  qty: 'Qty',
  rate: 'Rate',
  amount: 'Amount',
  discount: 'Discount',
  subtotal: 'Subtotal',
  saleDiscount: 'Sale discount',
  total: 'Total',
  vatIncluded: 'VAT included',
  customer: 'Customer',
  voided: 'VOIDED',
  vatNote: 'Prices include VAT.',
  thanks: 'Thank you for shopping with us.',
  methods: { cash: 'Cash', card: 'Card', mobile_wallet: 'Mobile wallet', due: 'Due' },
  unit: { piece: 'pcs', gram: 'kg', ml: 'L' } satisfies Record<ProductUnit, string>,
  per: { piece: 'per piece', gram: 'per kg', ml: 'per litre' } satisfies Record<
    ProductUnit,
    string
  >,
} as const;

const INK = '#1c1a17';
const MUTED = '#6b665f';
const LINE = '#dcd9d4';
const VOID_RED = '#b91c1c';

const mm = (value: number) => (value * 72) / 25.4;
const A4 = { width: mm(210), height: mm(297), margin: mm(14) };
const RECEIPT = { width: mm(80), margin: mm(3) };
/** Taller than any receipt; only used to find out how long the paper must be. */
const MEASURING_HEIGHT = 14_000;

function dateText(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

interface TotalRow {
  label: string;
  value: string;
  notes: string[];
  strong?: boolean;
  quiet?: boolean;
}

function totalRows(sale: Sale): TotalRow[] {
  const percent =
    sale.saleDiscount?.type === 'percent' ? ` (${discountToInput(sale.saleDiscount)})` : '';
  return [
    {
      label: LABELS.subtotal,
      value: formatPoisha(sale.subtotalPoisha - sale.lineDiscountPoisha),
      notes: [],
    },
    ...(sale.saleDiscountPoisha > 0
      ? [
          {
            label: `${LABELS.saleDiscount}${percent}`,
            value: formatPoisha(-sale.saleDiscountPoisha),
            notes: [],
          },
        ]
      : []),
    { label: LABELS.total, value: formatPoisha(sale.totalPoisha), notes: [], strong: true },
    { label: LABELS.vatIncluded, value: formatPoisha(sale.taxPoisha), notes: [], quiet: true },
    ...sale.payments.map((p) => ({
      label: LABELS.methods[p.method],
      value: formatPoisha(p.amountPoisha),
      notes: [
        ...(p.tenderedPoisha !== null && p.changePoisha !== null
          ? [`Received ${formatPoisha(p.tenderedPoisha)}, change ${formatPoisha(p.changePoisha)}`]
          : []),
        ...(p.reference ? [`Ref. ${p.reference}`] : []),
      ],
    })),
    ...(sale.customer
      ? [{ label: LABELS.customer, value: sale.customer.name, notes: [sale.customer.phone] }]
      : []),
  ];
}

function drawTotals(
  t: Typesetter,
  sale: Sale,
  box: { x: number; y: number; width: number },
  size: number,
): number {
  let y = box.y;
  for (const row of totalRows(sale)) {
    if (row.strong) {
      t.rule(box.x, y + 2, box.width, { color: INK, thickness: 0.8 });
      y += 6;
    }
    const style: TextStyle = {
      size: row.strong ? size * 1.25 : size,
      weight: row.strong ? 'semibold' : 'regular',
    };
    const labelWidth = box.width * 0.45;
    const label = t.text(row.label, box.x, y, labelWidth, {
      ...style,
      color: row.strong ? INK : MUTED,
    });
    let height = t.text(row.value, box.x + labelWidth, y, box.width - labelWidth, {
      ...style,
      color: row.quiet ? MUTED : INK,
      align: 'right',
    });
    for (const note of row.notes) {
      height += t.text(note, box.x, y + height, box.width, {
        size: size * 0.85,
        color: MUTED,
        align: 'right',
      });
    }
    y += Math.max(label, height) + 2;
  }
  return y;
}

function discountNote(line: Sale['lines'][number]): string | null {
  if (line.lineDiscountPoisha === 0) return null;
  const entered = line.discount ? ` ${discountToInput(line.discount)}` : '';
  return `${LABELS.discount}${entered} (${formatPoisha(-line.lineDiscountPoisha)})`;
}

const quantityText = (line: Sale['lines'][number]) =>
  `${formatDisplayQuantity(line.quantity, line.unit)} ${LABELS.unit[line.unit]}`;

function drawA4(t: Typesetter, sale: Sale, timeZone: string): void {
  const { margin, width, height } = A4;
  const inner = width - margin * 2;
  const bottom = height - margin - 20;
  let y = margin;

  // Header: the shop on the left, the invoice on the right.
  const half = inner / 2 - 8;
  let left = t.text(sale.shopName, margin, y, half, { size: 16, weight: 'bold', color: INK });
  left += t.text(LABELS.invoice, margin, y + left, half, { size: 10, color: MUTED });
  const rightX = margin + inner - half;
  let right = t.text(`${LABELS.invoice} ${sale.invoiceNumber}`, rightX, y, half, {
    size: 12,
    weight: 'semibold',
    color: INK,
    align: 'right',
  });
  for (const line of [
    `${LABELS.date}: ${dateText(sale.createdAt, timeZone)}`,
    `${LABELS.cashier}: ${sale.cashier.name}`,
  ]) {
    right += t.text(line, rightX, y + right, half, { size: 9.5, color: MUTED, align: 'right' });
  }
  if (sale.status === 'voided') {
    right += 6 + drawVoidStamp(t, rightX + half - 84, y + right + 6, 84);
  }
  y += Math.max(left, right) + 14;
  t.rule(margin, y, inner, { color: LINE });
  y += 16;

  const columns = {
    item: { x: margin, width: inner * 0.46 },
    qty: { x: margin + inner * 0.48, width: inner * 0.14 },
    rate: { x: margin + inner * 0.64, width: inner * 0.16 },
    amount: { x: margin + inner * 0.82, width: inner * 0.18 },
  };
  const drawHead = () => {
    const style: TextStyle = { size: 8, weight: 'semibold', color: MUTED };
    const h = t.text(LABELS.item.toUpperCase(), columns.item.x, y, columns.item.width, style);
    for (const key of ['qty', 'rate', 'amount'] as const) {
      const column = columns[key];
      t.text(LABELS[key].toUpperCase(), column.x, y, column.width, { ...style, align: 'right' });
    }
    y += h + 4;
    t.rule(margin, y, inner, { color: INK, thickness: 1.2 });
    y += 6;
  };
  const newPage = () => {
    t.doc.addPage();
    y = margin;
  };

  drawHead();
  const cell: TextStyle = { size: 10, color: INK };
  const note: TextStyle = { size: 8.5, color: MUTED };
  for (const line of sale.lines) {
    const discount = discountNote(line);
    const needed =
      t.wrap(line.productName, columns.item.width, { ...cell, weight: 'semibold' }).length *
        t.lineHeight(cell) +
      t.lineHeight(note) +
      8;
    if (y + needed > bottom) {
      newPage();
      drawHead();
    }
    let itemHeight = t.text(line.productName, columns.item.x, y, columns.item.width, {
      ...cell,
      weight: 'semibold',
    });
    if (discount) {
      itemHeight += t.text(discount, columns.item.x, y + itemHeight, columns.item.width, note);
    }
    t.text(quantityText(line), columns.qty.x, y, columns.qty.width, { ...cell, align: 'right' });
    let rateHeight = t.text(
      formatPoisha(line.unitPricePoisha),
      columns.rate.x,
      y,
      columns.rate.width,
      { ...cell, align: 'right' },
    );
    rateHeight += t.text(
      LABELS.per[line.unit],
      columns.rate.x,
      y + rateHeight,
      columns.rate.width,
      {
        ...note,
        align: 'right',
      },
    );
    t.text(
      formatPoisha(line.grossPoisha - line.lineDiscountPoisha),
      columns.amount.x,
      y,
      columns.amount.width,
      { ...cell, weight: 'semibold', align: 'right' },
    );
    y += Math.max(itemHeight, rateHeight) + 4;
    t.rule(margin, y, inner, { color: LINE, dashed: true });
    y += 6;
  }

  // Keep the totals and the footer together on one page.
  const totalsHeight = totalRows(sale).reduce((sum, row) => sum + 20 + row.notes.length * 13, 70);
  if (y + totalsHeight > bottom) newPage();
  y += 6;
  y = drawTotals(t, sale, { x: margin + inner * 0.5, y, width: inner * 0.5 }, 10);
  y += 22;
  t.rule(margin, y, inner, { color: LINE });
  y += 12;
  y += t.text(LABELS.vatNote, margin, y, inner, { size: 8.5, color: MUTED, align: 'center' });
  t.text(LABELS.thanks, margin, y + 2, inner, {
    size: 11,
    weight: 'semibold',
    color: INK,
    align: 'center',
  });

  const pages = t.doc.bufferedPageRange();
  if (pages.count > 1) {
    for (let i = 0; i < pages.count; i += 1) {
      t.doc.switchToPage(pages.start + i);
      t.text(
        `${sale.invoiceNumber} · ${String(i + 1)} / ${String(pages.count)}`,
        margin,
        height - margin - 8,
        inner,
        { size: 8, color: MUTED, align: 'center' },
      );
    }
  }
}

function drawReceipt(t: Typesetter, sale: Sale, timeZone: string): number {
  const { margin, width } = RECEIPT;
  const inner = width - margin * 2;
  const small: TextStyle = { size: 8, color: INK };
  let y = margin + 4;

  y += t.text(sale.shopName, margin, y, inner, { size: 12, weight: 'bold', align: 'center' });
  y += t.text(`${LABELS.invoice} ${sale.invoiceNumber}`, margin, y, inner, {
    size: 9.5,
    weight: 'semibold',
    align: 'center',
  });
  y += t.text(`${LABELS.date}: ${dateText(sale.createdAt, timeZone)}`, margin, y, inner, {
    ...small,
    align: 'center',
  });
  y += t.text(`${LABELS.cashier}: ${sale.cashier.name}`, margin, y, inner, {
    ...small,
    align: 'center',
  });
  if (sale.status === 'voided') y += 5 + drawVoidStamp(t, width / 2 - 42, y + 5, 84);
  y += 6;
  t.rule(margin, y, inner, { color: MUTED, dashed: true });
  y += 5;

  const amountWidth = inner * 0.3;
  const qtyWidth = inner * 0.22;
  const itemWidth = inner - amountWidth - qtyWidth - 4;
  const qtyX = margin + itemWidth + 2;
  const amountX = margin + inner - amountWidth;
  const head: TextStyle = { size: 7, weight: 'semibold', color: MUTED };
  t.text(LABELS.item.toUpperCase(), margin, y, itemWidth, head);
  t.text(LABELS.qty.toUpperCase(), qtyX, y, qtyWidth, { ...head, align: 'right' });
  y += t.text(LABELS.amount.toUpperCase(), amountX, y, amountWidth, { ...head, align: 'right' });
  t.rule(margin, y + 2, inner, { color: INK, thickness: 0.9 });
  y += 5;

  for (const line of sale.lines) {
    let h = t.text(line.productName, margin, y, itemWidth, { ...small, weight: 'semibold' });
    t.text(quantityText(line), qtyX, y, qtyWidth, { ...small, align: 'right' });
    t.text(formatPoisha(line.grossPoisha - line.lineDiscountPoisha), amountX, y, amountWidth, {
      ...small,
      weight: 'semibold',
      align: 'right',
    });
    const notes = [
      discountNote(line),
      `${formatPoisha(line.unitPricePoisha)} ${LABELS.per[line.unit]}`,
    ];
    for (const note of notes) {
      if (note) h += t.text(note, margin, y + h, itemWidth + qtyWidth, { size: 7, color: MUTED });
    }
    y += h + 2;
    t.rule(margin, y, inner, { color: LINE, dashed: true });
    y += 3;
  }

  y = drawTotals(t, sale, { x: margin, y: y + 2, width: inner }, 8);
  y += 5;
  t.rule(margin, y, inner, { color: MUTED, dashed: true });
  y += 6;
  y += t.text(LABELS.vatNote, margin, y, inner, { size: 7, color: MUTED, align: 'center' });
  y += t.text(LABELS.thanks, margin, y, inner, { size: 8.5, weight: 'semibold', align: 'center' });
  return y + margin + 4;
}

function drawVoidStamp(t: Typesetter, x: number, y: number, width: number): number {
  const height = 20;
  t.doc.save().rotate(-3, { origin: [x + width / 2, y + height / 2] });
  t.doc.lineWidth(2).strokeColor(VOID_RED).rect(x, y, width, height).stroke();
  t.text(LABELS.voided, x, y + 2, width, {
    size: 11,
    weight: 'bold',
    color: VOID_RED,
    align: 'center',
  });
  t.doc.restore();
  return height;
}

function createDocument(sale: Sale, size: [number, number]): PDFKit.PDFDocument {
  return new PDFDocument({
    size,
    margin: 0,
    bufferPages: true,
    info: {
      Title: `${LABELS.invoice} ${sale.invoiceNumber}`,
      Author: sale.shopName,
      Creator: 'DokanFlow',
      // The sale's time, not now: the same sale always gives the same file.
      CreationDate: new Date(sale.createdAt),
    },
  });
}

/**
 * The invoice as a PDF, laid out like the web invoice page: A4, or 80 mm thermal paper
 * cut to the receipt's length. Not a Mushak invoice.
 */
export async function renderInvoicePdf(
  sale: Sale,
  format: DocumentFormat,
  timeZone: string,
): Promise<Buffer> {
  let doc: PDFKit.PDFDocument;
  if (format === 'receipt') {
    const measuring = createDocument(sale, [RECEIPT.width, MEASURING_HEIGHT]);
    const length = drawReceipt(new Typesetter(measuring), sale, timeZone);
    doc = createDocument(sale, [RECEIPT.width, Math.ceil(length)]);
    drawReceipt(new Typesetter(doc), sale, timeZone);
  } else {
    doc = createDocument(sale, [A4.width, A4.height]);
    drawA4(new Typesetter(doc), sale, timeZone);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);
    doc.end();
  });
}
