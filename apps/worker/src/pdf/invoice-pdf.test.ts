import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { exampleSale } from '../../test/sale-fixture.js';
import { renderInvoicePdf } from './invoice-pdf.js';
import { splitRuns } from './typesetter.js';

async function read(pdf: Buffer) {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    const [, , width = 0, height = 0] = page.view;
    pages.push({
      width: (width / 72) * 25.4,
      height: (height / 72) * 25.4,
      text: items.map((item) => ('str' in item ? item.str : '')).join(''),
    });
  }
  return pages;
}

describe('renderInvoicePdf', () => {
  it('lays out A4 with every figure of the invoice page', async () => {
    const pages = await read(await renderInvoicePdf(exampleSale(), 'a4', 'Asia/Dhaka'));
    expect(pages).toHaveLength(1);
    const [page] = pages;
    expect(page?.width).toBeCloseTo(210, 0);
    expect(page?.height).toBeCloseTo(297, 0);
    for (const expected of [
      'Invoice INV-000245',
      '11 Dec 2026, 00:30', // 18:30 UTC the day before
      'Nusrat Jahan',
      'Miniket Rice',
      '10.5 kg',
      'per kg',
      'Discount 10% (-৳78.90)',
      '৳710.07',
      'Sale discount',
      '-৳50.00',
      '৳1,060.10',
      '৳27.21',
      'Received ৳1,000.00, change ৳500.00',
      'Ref. BKA7Q2M9XD',
      '+8801712345678',
      'Thank you for shopping with us.',
    ]) {
      expect(page?.text).toContain(expected);
    }
    expect(page?.text).not.toContain('VOIDED');
  });

  it('cuts the 80 mm receipt to its length and leaves out the rate column', async () => {
    const [short] = await read(await renderInvoicePdf(exampleSale(), 'receipt', 'Asia/Dhaka'));
    expect(short?.width).toBeCloseTo(80, 0);
    expect(short?.text).toContain('৳1,060.10');
    expect(short?.text).not.toContain('RATE');
    const { lines } = exampleSale();
    const many = exampleSale({ lines: Array.from({ length: 10 }, () => lines).flat() });
    const long = await read(await renderInvoicePdf(many, 'receipt', 'Asia/Dhaka'));
    expect(long).toHaveLength(1);
    expect(long[0]?.height).toBeGreaterThan((short?.height ?? 0) * 3);
  });

  it('continues a long A4 invoice on numbered pages', async () => {
    const { lines } = exampleSale();
    const sale = exampleSale({ lines: Array.from({ length: 20 }, () => lines).flat() });
    const pages = await read(await renderInvoicePdf(sale, 'a4', 'Asia/Dhaka'));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]?.text).toContain(`INV-000245 · 1 / ${String(pages.length)}`);
    expect(pages.every((p) => p.text.includes('AMOUNT') || p.text.includes('Total'))).toBe(true);
  });

  it('stamps a voided sale, and gives the same bytes every time', async () => {
    const voided = exampleSale({ status: 'voided' });
    const first = await renderInvoicePdf(voided, 'a4', 'Asia/Dhaka');
    expect((await read(first))[0]?.text).toContain('VOIDED');
    expect((await renderInvoicePdf(voided, 'a4', 'Asia/Dhaka')).equals(first)).toBe(true);
  });
});

describe('splitRuns', () => {
  it('gives each script its own run and marks what no font can draw', () => {
    expect(splitRuns('৳5 চাল é ő 🙂')).toEqual([
      { script: 'bengali', text: '৳' },
      { script: 'latin', text: '5 ' },
      { script: 'bengali', text: 'চাল' },
      { script: 'latin', text: ' é ' },
      { script: 'latinExt', text: 'ő' },
      { script: 'latin', text: ' ?' },
    ]);
  });
});
