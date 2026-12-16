import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type TransactionClient, withDbContext } from '@dokanflow/db';
import {
  type CreatePaymentLinkRequest,
  formatPoisha,
  type PaymentIntent,
  type PaymentIntentListResponse,
  type PublicPaymentIntent,
} from '@dokanflow/shared';
import type { AuthContext } from '../auth/auth-context.js';
import { ApiHttpException } from '../common/api-http.exception.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { ApiEnv } from '../config/env.js';
import { API_PREFIX } from '../app.setup.js';
import { PrismaService } from '../infra/prisma.service.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProvider,
  PaymentProviderError,
  type PaymentProviderName,
} from './payment-provider.js';

export type CallbackKind = 'ipn' | 'success' | 'fail' | 'cancel';

/** What we did with a callback; stored on payment_callbacks for known intents. */
export type CallbackOutcome =
  | 'confirmed'
  | 'already_confirmed'
  | 'not_valid'
  | 'rejected_mismatch'
  | 'missing_val_id'
  | 'wrong_provider'
  | 'provider_error'
  | 'recorded'
  | 'unknown_transaction';

/** Fields worth keeping from a callback; anything else the sender adds is dropped. */
const KEPT_FIELDS = [
  'status',
  'tran_id',
  'val_id',
  'amount',
  'currency',
  'bank_tran_id',
  'card_type',
  'tran_date',
  'error',
] as const;

const TRAN_ID = /^[A-Za-z0-9_-]{16,64}$/;

const intentSelect = {
  id: true,
  tenantId: true,
  customerId: true,
  tranId: true,
  provider: true,
  amountPoisha: true,
  currency: true,
  status: true,
  gatewayUrl: true,
  createdByUserId: true,
  createdAt: true,
  completedAt: true,
} satisfies Prisma.PaymentIntentSelect;

type IntentRow = Prisma.PaymentIntentGetPayload<{ select: typeof intentSelect }>;

function toPaymentIntent(row: IntentRow): PaymentIntent {
  return {
    id: row.id,
    tranId: row.tranId,
    provider: row.provider === 'sslcommerz' ? 'sslcommerz' : 'mock',
    amountPoisha: row.amountPoisha,
    currency: 'BDT',
    status: row.status,
    gatewayUrl: row.gatewayUrl,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

/** Keeps only the known string fields of an untrusted callback body. */
export function sanitizeCallbackFields(body: unknown): Record<string, string> {
  const fields: Record<string, string> = {};
  if (typeof body !== 'object' || body === null) return fields;
  const record = body as Record<string, unknown>;
  for (const key of KEPT_FIELDS) {
    const value = record[key];
    if (typeof value === 'string' && value.length <= 256) fields[key] = value;
  }
  return fields;
}

/**
 * Online payment of a customer's due through a PaymentProvider.
 *
 * A callback (IPN or browser return) is only a hint that something happened. A
 * payment is recorded only after the provider's own validation API confirms it,
 * and the transaction id, amount and currency all match the intent we created.
 * The intent row is locked while confirming, and it can pay at most once (one due
 * payment per intent, unique in the database), so duplicate or concurrent
 * callbacks record the payment exactly once.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(APP_CONFIG) private readonly config: ApiEnv,
  ) {}

  get providerName(): PaymentProviderName {
    return this.provider.name;
  }

  callbackUrls(provider: PaymentProviderName) {
    const base = `${this.config.API_PUBLIC_URL}/${API_PREFIX}/payments/${provider}`;
    return {
      success: `${base}/return/success`,
      fail: `${base}/return/fail`,
      cancel: `${base}/return/cancel`,
      ipn: `${base}/ipn`,
    };
  }

  /** Where the payer's browser ends up after the gateway. */
  resultUrl(tranId: string | null, outcome: string): string {
    const url = new URL('/pay/result', this.config.WEB_PUBLIC_URL);
    if (tranId !== null && TRAN_ID.test(tranId)) url.searchParams.set('tranId', tranId);
    url.searchParams.set('outcome', outcome);
    return url.toString();
  }

  /**
   * Opens a gateway session for (part of) a customer's due. The amount may not be
   * more than they owe right now. The provider is called outside any transaction,
   * so a slow gateway never holds database locks.
   */
  async createLink(
    auth: AuthContext,
    customerId: string,
    input: CreatePaymentLinkRequest,
  ): Promise<PaymentIntent> {
    if (this.provider.name === 'disabled') {
      throw new ApiHttpException(503, 'SERVICE_UNAVAILABLE', 'Online payments are turned off');
    }
    const context = await withDbContext(this.prisma.client, auth, async (tx) => {
      const customer = await tx.customer.findUnique({
        where: { id: customerId },
        select: { name: true, phone: true, balance: { select: { balancePoisha: true } } },
      });
      if (!customer) throw new NotFoundException('Customer not found');
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: auth.tenantId },
        select: { name: true },
      });
      return { customer, shopName: tenant.name };
    });
    const balance = context.customer.balance?.balancePoisha ?? 0;
    if (input.amountPoisha > balance) {
      throw new ApiHttpException(
        409,
        'OVERPAYMENT',
        balance > 0
          ? `The customer owes only ${formatPoisha(balance)}`
          : 'The customer owes nothing',
        [{ path: 'amountPoisha', message: 'This is more than the customer owes' }],
      );
    }

    const tranId = `DF${randomBytes(16).toString('hex')}`;
    let session;
    try {
      session = await this.provider.createSession({
        tranId,
        amountPoisha: input.amountPoisha,
        currency: 'BDT',
        shopName: context.shopName,
        customer: { name: context.customer.name, phone: context.customer.phone },
        urls: this.callbackUrls(this.provider.name),
      });
    } catch (error) {
      this.logger.warn(
        `Could not open a ${this.provider.name} session: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      throw new ApiHttpException(
        503,
        'SERVICE_UNAVAILABLE',
        'The payment gateway is not available right now',
      );
    }

    return withDbContext(this.prisma.client, auth, async (tx) => {
      const row = await tx.paymentIntent.create({
        data: {
          tenantId: auth.tenantId,
          customerId,
          provider: this.provider.name,
          tranId,
          amountPoisha: input.amountPoisha,
          gatewayUrl: session.gatewayUrl,
          providerSessionKey: session.sessionKey,
          createdByUserId: auth.userId,
        },
        select: intentSelect,
      });
      return toPaymentIntent(row);
    });
  }

  async listForCustomer(auth: AuthContext, customerId: string): Promise<PaymentIntentListResponse> {
    return withDbContext(this.prisma.client, auth, async (tx) => {
      const exists = await tx.customer.count({ where: { id: customerId } });
      if (exists === 0) throw new NotFoundException('Customer not found');
      const rows = await tx.paymentIntent.findMany({
        where: { customerId },
        select: intentSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
      });
      return {
        items: rows.map(toPaymentIntent),
        available: this.provider.name !== 'disabled',
      };
    });
  }

  /** The minimal public view a payer sees. The tran_id (128 random bits) is the only key. */
  async publicIntent(tranId: string): Promise<PublicPaymentIntent> {
    const intent = await this.findByTranId(tranId);
    if (!intent) throw new NotFoundException('Payment not found');
    return withDbContext(
      this.prisma.client,
      { tenantId: intent.tenantId, userId: null },
      async (tx) => {
        const [tenant, customer] = [
          await tx.tenant.findUniqueOrThrow({
            where: { id: intent.tenantId },
            select: { name: true },
          }),
          await tx.customer.findUniqueOrThrow({
            where: { id: intent.customerId },
            select: { name: true },
          }),
        ];
        return {
          tranId: intent.tranId,
          shopName: tenant.name,
          customerName: customer.name,
          amountPoisha: intent.amountPoisha,
          currency: 'BDT',
          status: intent.status,
        };
      },
    );
  }

  /**
   * Handles an IPN or browser return. Never throws for bad input: a gateway retries
   * on errors, and a forged callback deserves no detail. Returns what was done.
   */
  async handleCallback(
    provider: PaymentProviderName,
    kind: CallbackKind,
    body: unknown,
  ): Promise<CallbackOutcome> {
    const fields = sanitizeCallbackFields(body);
    const tranId = fields.tran_id ?? '';
    const intent = TRAN_ID.test(tranId) ? await this.findByTranId(tranId) : null;
    if (!intent) {
      // Not ours (or forged). Nothing to attach it to, so it is only logged.
      this.logger.warn(`Ignored ${provider} ${kind} callback for an unknown transaction`);
      return 'unknown_transaction';
    }

    const record = (outcome: CallbackOutcome) => this.recordCallback(intent, kind, fields, outcome);
    if (intent.provider !== provider || provider !== this.provider.name) {
      return record('wrong_provider');
    }
    // A failure or cancellation cannot be verified here, and a later retry on the
    // gateway may still succeed, so it only goes in the log.
    if (kind === 'fail' || kind === 'cancel') return record('recorded');
    if (intent.status === 'succeeded') return record('already_confirmed');

    const valId = fields.val_id;
    if (!valId || valId.length > 128) return record('missing_val_id');

    let validation;
    try {
      validation = await this.provider.validate(valId);
    } catch (error) {
      this.logger.warn(
        `Validation of ${intent.tranId} failed: ${error instanceof PaymentProviderError ? error.message : 'unknown error'}`,
      );
      await record('provider_error');
      // Let the gateway retry the IPN later.
      throw new ApiHttpException(503, 'SERVICE_UNAVAILABLE', 'Payment validation unavailable');
    }
    if (!validation.valid) return record('not_valid');
    if (
      validation.tranId !== intent.tranId ||
      validation.amountPoisha !== intent.amountPoisha ||
      validation.currency !== intent.currency
    ) {
      this.logger.warn(`Rejected ${intent.tranId}: validated payment does not match the intent`);
      return record('rejected_mismatch');
    }
    return this.confirm(intent, kind, fields, validation.valId, validation.bankTranId);
  }

  /** Records the payment once, under a lock on the intent. */
  private async confirm(
    intent: IntentRow,
    kind: CallbackKind,
    fields: Record<string, string>,
    valId: string,
    bankTranId: string | null,
  ): Promise<CallbackOutcome> {
    return withDbContext(
      this.prisma.client,
      { tenantId: intent.tenantId, userId: intent.createdByUserId },
      async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: string }[]>`
          SELECT status::text AS status FROM payment_intents
          WHERE tenant_id = ${intent.tenantId}::uuid AND id = ${intent.id}::uuid
          FOR UPDATE`;
        if (!locked) throw new Error('Payment intent disappeared');
        if (locked.status === 'succeeded') {
          await this.insertCallback(tx, intent, kind, fields, 'already_confirmed');
          return 'already_confirmed';
        }
        await tx.paymentIntent.update({
          where: { id: intent.id },
          data: { status: 'succeeded', valId, completedAt: new Date() },
        });
        const payment = await tx.duePayment.create({
          data: {
            tenantId: intent.tenantId,
            customerId: intent.customerId,
            method: 'online',
            amountPoisha: intent.amountPoisha,
            reference: (bankTranId ?? valId).slice(0, 64),
            paymentIntentId: intent.id,
            receivedByUserId: intent.createdByUserId,
          },
          select: { id: true },
        });
        // Money already received: it may leave store credit if the customer paid
        // the same due another way in the meantime.
        await tx.customerLedgerEntry.create({
          data: {
            tenantId: intent.tenantId,
            customerId: intent.customerId,
            type: 'payment',
            amountPoisha: -intent.amountPoisha,
            duePaymentId: payment.id,
            allowsCredit: true,
            note: `Online payment ${intent.tranId}`,
            actorUserId: intent.createdByUserId,
          },
        });
        await this.insertCallback(tx, intent, kind, fields, 'confirmed');
        this.logger.log(`Confirmed online payment ${intent.tranId}`);
        return 'confirmed';
      },
    );
  }

  private async recordCallback(
    intent: IntentRow,
    kind: CallbackKind,
    fields: Record<string, string>,
    outcome: CallbackOutcome,
  ): Promise<CallbackOutcome> {
    await withDbContext(this.prisma.client, { tenantId: intent.tenantId, userId: null }, (tx) =>
      this.insertCallback(tx, intent, kind, fields, outcome),
    );
    return outcome;
  }

  private async insertCallback(
    tx: TransactionClient,
    intent: IntentRow,
    kind: CallbackKind,
    fields: Record<string, string>,
    outcome: CallbackOutcome,
  ): Promise<void> {
    await tx.paymentCallback.create({
      data: {
        tenantId: intent.tenantId,
        paymentIntentId: intent.id,
        kind,
        payload: fields,
        outcome,
      },
    });
  }

  /**
   * Finds an intent by tran_id without a tenant context, through the read-only
   * payment_intents_callback_lookup policy. Nothing else is visible this way.
   */
  private async findByTranId(tranId: string): Promise<IntentRow | null> {
    if (!TRAN_ID.test(tranId)) return null;
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT set_config('app.tenant_id', '', true),
               set_config('app.user_id', '', true),
               set_config('app.payment_tran_id', ${tranId}, true)`;
      return tx.paymentIntent.findUnique({ where: { tranId }, select: intentSelect });
    });
  }
}
