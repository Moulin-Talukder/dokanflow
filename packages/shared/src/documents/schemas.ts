import { z } from 'zod';
import { jobResultStatusSchema } from '../reports/schemas.js';

export const documentFormatSchema = z.enum(['a4', 'receipt']);
export type DocumentFormat = z.infer<typeof documentFormatSchema>;

export const requestInvoicePdfSchema = z.object({ format: documentFormatSchema });
export type RequestInvoicePdf = z.infer<typeof requestInvoicePdfSchema>;

/** A generated file. `ready` means GET /documents/:id/file will return it. */
export const documentSchema = z.object({
  id: z.uuid(),
  format: documentFormatSchema,
  status: jobResultStatusSchema,
  fileName: z.string(),
});
export type DocumentInfo = z.infer<typeof documentSchema>;
