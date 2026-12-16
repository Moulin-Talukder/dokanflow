import { z } from 'zod';
import { phoneSchema } from '../auth/schemas.js';
import { paginatedSchema, PAGE_SIZE_MAX } from '../inventory/schemas.js';
import { MAX_SALE_TOTAL_POISHA } from '../money/money.js';

const name = z.string().trim().min(1, 'validation.required').max(120, 'validation.tooLong');
const address = z.string().trim().max(300, 'validation.tooLong');
/** Null means no limit. 0 means no credit at all. */
const creditLimit = z
  .number()
  .int('validation.wholeNumber')
  .min(0, 'validation.nonNegative')
  .max(MAX_SALE_TOTAL_POISHA, 'validation.tooLarge');
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(20);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date');
const person = z.object({ id: z.uuid(), name: z.string() });

export const createCustomerRequestSchema = z.object({
  name,
  /** Normalized to +8801XXXXXXXXX; unique per shop. */
  phone: phoneSchema,
  address: address.nullable().default(null),
  creditLimitPoisha: creditLimit.nullable().default(null),
});
export type CreateCustomerRequest = z.infer<typeof createCustomerRequestSchema>;
export type CreateCustomerInput = z.input<typeof createCustomerRequestSchema>;

export const updateCustomerRequestSchema = z
  .object({
    name,
    phone: phoneSchema,
    address: address.nullable(),
    creditLimitPoisha: creditLimit.nullable(),
    archived: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'validation.noChanges' });
export type UpdateCustomerRequest = z.infer<typeof updateCustomerRequestSchema>;

export const customerSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string(),
  address: z.string().nullable(),
  creditLimitPoisha: z.number().int().nullable(),
  /** What the customer owes; negative is store credit. */
  balancePoisha: z.number().int(),
  archived: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Customer = z.infer<typeof customerSchema>;

export const customerListQuerySchema = z.object({
  /** Name (substring) or phone (any spelling of the number, or its digits). */
  search: z.string().trim().max(100).optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
  page,
  pageSize,
});
export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;

export const customerListResponseSchema = paginatedSchema(customerSchema);
export type CustomerListResponse = z.infer<typeof customerListResponseSchema>;

export const duesQuerySchema = z.object({ page, pageSize });
export type DuesQuery = z.infer<typeof duesQuerySchema>;

/** Customers who owe money, largest balance first. */
export const duesListResponseSchema = paginatedSchema(customerSchema).extend({
  totalOutstandingPoisha: z.number().int(),
});
export type DuesListResponse = z.infer<typeof duesListResponseSchema>;

export const ledgerEntryTypeSchema = z.enum(['sale_due', 'payment', 'sale_void']);

export const duePaymentMethodSchema = z.enum(['cash', 'card', 'mobile_wallet', 'online']);
export type DuePaymentMethod = z.infer<typeof duePaymentMethodSchema>;

export const ledgerEntrySchema = z.object({
  id: z.uuid(),
  type: ledgerEntryTypeSchema,
  amountPoisha: z.number().int(),
  balanceAfterPoisha: z.number().int(),
  sale: z.object({ id: z.uuid(), invoiceNumber: z.string() }).nullable(),
  payment: z
    .object({ id: z.uuid(), method: duePaymentMethodSchema, reference: z.string().nullable() })
    .nullable(),
  note: z.string().nullable(),
  actor: person,
  createdAt: z.iso.datetime(),
});
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;

export const ledgerListQuerySchema = z.object({ page, pageSize });
export type LedgerListQuery = z.infer<typeof ledgerListQuerySchema>;

export const ledgerListResponseSchema = paginatedSchema(ledgerEntrySchema);
export type LedgerListResponse = z.infer<typeof ledgerListResponseSchema>;

/** Calendar days in Asia/Dhaka, inclusive. */
export const statementQuerySchema = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'validation.dateRange' });
export type StatementQuery = z.infer<typeof statementQuerySchema>;

export const statementSchema = z.object({
  shopName: z.string(),
  customer: customerSchema,
  from: isoDate,
  to: isoDate,
  openingBalancePoisha: z.number().int(),
  chargesPoisha: z.number().int(),
  creditsPoisha: z.number().int(),
  closingBalancePoisha: z.number().int(),
  entries: z.array(ledgerEntrySchema),
});
export type Statement = z.infer<typeof statementSchema>;

/** A due collected at the counter. Online payments go through payment links. */
export const collectDueRequestSchema = z.object({
  method: z.enum(['cash', 'card', 'mobile_wallet']),
  amountPoisha: z
    .number()
    .int('validation.wholeNumber')
    .min(1, 'validation.positive')
    .max(MAX_SALE_TOTAL_POISHA, 'validation.tooLarge'),
  reference: z
    .string()
    .trim()
    .max(64, 'validation.tooLong')
    .regex(/^[\w./ -]*$/, 'validation.reference')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .default(null),
});
export type CollectDueRequest = z.infer<typeof collectDueRequestSchema>;
export type CollectDueInput = z.input<typeof collectDueRequestSchema>;

export const duePaymentSchema = z.object({
  id: z.uuid(),
  method: duePaymentMethodSchema,
  amountPoisha: z.number().int(),
  reference: z.string().nullable(),
  receivedBy: person,
  createdAt: z.iso.datetime(),
});
export type DuePayment = z.infer<typeof duePaymentSchema>;

export const collectDueResponseSchema = z.object({
  payment: duePaymentSchema,
  balancePoisha: z.number().int(),
});
export type CollectDueResponse = z.infer<typeof collectDueResponseSchema>;

// --- Online payment links -------------------------------------------------------

/** SSLCommerz accepts 10.00 to 500,000.00 BDT per transaction. */
export const MIN_ONLINE_PAYMENT_POISHA = 1_000;
export const MAX_ONLINE_PAYMENT_POISHA = 50_000_000;

export const createPaymentLinkRequestSchema = z.object({
  amountPoisha: z
    .number()
    .int('validation.wholeNumber')
    .min(MIN_ONLINE_PAYMENT_POISHA, 'validation.onlineMin')
    .max(MAX_ONLINE_PAYMENT_POISHA, 'validation.tooLarge'),
});
export type CreatePaymentLinkRequest = z.infer<typeof createPaymentLinkRequestSchema>;

export const paymentIntentStatusSchema = z.enum(['pending', 'succeeded', 'failed', 'cancelled']);
export type PaymentIntentStatus = z.infer<typeof paymentIntentStatusSchema>;

export const paymentIntentSchema = z.object({
  id: z.uuid(),
  tranId: z.string(),
  provider: z.enum(['mock', 'sslcommerz']),
  amountPoisha: z.number().int(),
  currency: z.literal('BDT'),
  status: paymentIntentStatusSchema,
  gatewayUrl: z.string(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});
export type PaymentIntent = z.infer<typeof paymentIntentSchema>;

export const paymentIntentListResponseSchema = z.object({
  items: z.array(paymentIntentSchema),
  /** False when this installation has online payments turned off. */
  available: z.boolean(),
});
export type PaymentIntentListResponse = z.infer<typeof paymentIntentListResponseSchema>;

/** Public, minimal view for the payer: what is being paid and to whom. */
export const publicPaymentIntentSchema = z.object({
  tranId: z.string(),
  shopName: z.string(),
  customerName: z.string(),
  amountPoisha: z.number().int(),
  currency: z.literal('BDT'),
  status: paymentIntentStatusSchema,
});
export type PublicPaymentIntent = z.infer<typeof publicPaymentIntentSchema>;

export const mockGatewayOutcomeSchema = z.object({
  outcome: z.enum(['success', 'fail', 'cancel']),
});
export type MockGatewayOutcome = z.infer<typeof mockGatewayOutcomeSchema>;
