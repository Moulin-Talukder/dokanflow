import { invoicePdfJobSchema, loadSale } from '@dokanflow/server';
import { UnrecoverableError } from 'bullmq';
import type { JobHandler } from '../context.js';
import { renderInvoicePdf } from '../pdf/invoice-pdf.js';

/**
 * Renders one document row to a PDF file. The file's name depends only on the sale, the
 * format and the variant, so running twice replaces the same file and never adds one.
 */
export const invoicePdfHandler: JobHandler = {
  async run({ db, storage, now }, data) {
    const job = invoicePdfJobSchema.parse(data);
    const loaded = await db.forShop(job.tenantId, async (tx) => {
      const document = await tx.document.findUnique({
        where: { id: job.documentId, tenantId: job.tenantId },
      });
      // Also the answer for another shop's document: RLS hides it.
      if (!document) return null;
      const sale = await loadSale(tx, job.tenantId, document.saleId);
      const { timezone } = await tx.tenant.findUniqueOrThrow({
        where: { id: job.tenantId },
        select: { timezone: true },
      });
      return { document, sale, timezone };
    });
    if (!loaded?.sale) throw new UnrecoverableError('Document or sale not found in this shop');
    const { document, sale, timezone } = loaded;

    if (document.generation !== job.generation) return { skipped: 'superseded' };
    if (
      document.status === 'ready' &&
      document.storageKey &&
      (await storage.exists(document.storageKey))
    ) {
      return { skipped: 'already done' };
    }
    if (sale.status !== document.variant) {
      // Voided since it was requested: an invoice without the stamp must not go out.
      throw new UnrecoverableError('The sale was voided after this file was requested');
    }

    const pdf = await renderInvoicePdf(sale, document.format, timezone);
    const key = `${job.tenantId}/invoices/${sale.id}/${document.format}-${document.variant}.pdf`;
    await storage.put(key, pdf);
    await db.forShop(job.tenantId, (tx) =>
      tx.document.updateMany({
        where: { id: document.id, tenantId: job.tenantId, generation: job.generation },
        data: {
          status: 'ready',
          storageKey: key,
          sizeBytes: pdf.byteLength,
          error: null,
          readyAt: now(),
        },
      }),
    );
    return { key, bytes: pdf.byteLength };
  },

  async onExhausted({ db }, data, error) {
    const job = invoicePdfJobSchema.parse(data);
    await db.forShop(job.tenantId, (tx) =>
      tx.document.updateMany({
        where: {
          id: job.documentId,
          tenantId: job.tenantId,
          generation: job.generation,
          status: 'pending',
        },
        data: { status: 'failed', error: error.message.slice(0, 500) },
      }),
    );
  },
};
