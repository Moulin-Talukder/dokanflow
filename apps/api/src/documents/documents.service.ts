import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type Document, withDbContext } from '@dokanflow/db';
import type { FileStorage, StoredFile } from '@dokanflow/server';
import { type DocumentFormat, type DocumentInfo, formatInvoiceNumber } from '@dokanflow/shared';
import type { AuthContext } from '../auth/auth-context.js';
import { PrismaService } from '../infra/prisma.service.js';
import { FILE_STORAGE, JobProducer } from '../jobs/job-producer.js';

function toDocument(
  row: Pick<Document, 'id' | 'format' | 'status'>,
  invoiceNo: number,
): DocumentInfo {
  return {
    id: row.id,
    format: row.format,
    status: row.status,
    fileName: `${formatInvoiceNumber(invoiceNo)}${row.format === 'receipt' ? '-80mm' : ''}.pdf`,
  };
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobProducer,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  /**
   * Asks for a sale's invoice as a PDF. There is one document per sale, format and sale
   * status, so asking again returns the same one: ready at once if the file exists, or
   * made again if it failed or the file is gone.
   */
  async requestInvoice(
    auth: AuthContext,
    saleId: string,
    format: DocumentFormat,
  ): Promise<DocumentInfo> {
    const { document, invoiceNo } = await withDbContext(this.prisma.client, auth, async (tx) => {
      const sale = await tx.sale.findUnique({
        where: { id: saleId, tenantId: auth.tenantId },
        select: { status: true, invoiceNo: true },
      });
      if (!sale) throw new NotFoundException('Sale not found');
      const key = { tenantId: auth.tenantId, saleId, format, variant: sale.status };
      // Two requests at once: one inserts, the other waits for it and finds the row.
      await tx.document.createMany({
        data: [{ ...key, createdByUserId: auth.userId }],
        skipDuplicates: true,
      });
      await tx.$queryRaw`
        SELECT 1 FROM documents
        WHERE tenant_id = ${auth.tenantId}::uuid AND sale_id = ${saleId}::uuid
          AND format = ${format}::document_format AND variant = ${sale.status}::sale_status
        FOR UPDATE`;
      let row = await tx.document.findUniqueOrThrow({
        where: { tenantId_saleId_format_variant: key },
      });
      const missing =
        row.status === 'ready' &&
        !(row.storageKey !== null && (await this.storage.exists(row.storageKey)));
      if (row.status === 'failed' || missing) {
        row = await tx.document.update({
          where: { id: row.id },
          data: {
            status: 'pending',
            generation: { increment: 1 },
            error: null,
            requestedAt: new Date(),
          },
        });
      }
      return { document: row, invoiceNo: sale.invoiceNo };
    });
    if (document.status === 'pending') {
      await this.jobs.invoicePdf({
        tenantId: auth.tenantId,
        documentId: document.id,
        generation: document.generation,
      });
    }
    return toDocument(document, invoiceNo);
  }

  async get(auth: AuthContext, id: string): Promise<DocumentInfo> {
    const row = await this.find(auth, id);
    return toDocument(row, row.sale.invoiceNo);
  }

  async open(auth: AuthContext, id: string): Promise<{ file: StoredFile; fileName: string }> {
    const row = await this.find(auth, id);
    // Voided since: the file lacks the stamp, so it must be requested again.
    const current = row.status === 'ready' && row.variant === row.sale.status;
    const file = current && row.storageKey ? await this.storage.get(row.storageKey) : null;
    if (!file) throw new NotFoundException('The file is not available. Request it again.');
    return { file, fileName: toDocument(row, row.sale.invoiceNo).fileName };
  }

  private async find(auth: AuthContext, id: string) {
    const row = await withDbContext(this.prisma.client, auth, (tx) =>
      tx.document.findUnique({
        where: { id, tenantId: auth.tenantId },
        include: { sale: { select: { invoiceNo: true, status: true } } },
      }),
    );
    if (!row) throw new NotFoundException('Document not found');
    return row;
  }
}
