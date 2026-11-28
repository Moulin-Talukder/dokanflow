import {
  Body,
  Controller,
  Get,
  Inject,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type CreatePaymentLinkRequest,
  createPaymentLinkRequestSchema,
  type MockGatewayOutcome,
  mockGatewayOutcomeSchema,
  type PaymentIntent,
  type PaymentIntentListResponse,
  paymentIntentListResponseSchema,
  paymentIntentSchema,
  type PublicPaymentIntent,
  publicPaymentIntentSchema,
} from '@dokanflow/shared';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth-context.js';
import { CurrentAuth, Public, RequirePermission } from '../auth/decorators.js';
import { toOpenApiSchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { RateLimit, RateLimitGuard } from '../rate-limit/rate-limit.guard.js';
import { MockPaymentProvider } from './mock.provider.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProvider,
  type PaymentProviderName,
} from './payment-provider.js';
import { type CallbackKind, PaymentsService, sanitizeCallbackFields } from './payments.service.js';

const customerId = new ParseUUIDPipe();

function providerParam(value: string): PaymentProviderName {
  if (value === 'mock' || value === 'sslcommerz') return value;
  throw new NotFoundException('Unknown payment provider');
}

function returnKind(value: string): Exclude<CallbackKind, 'ipn'> {
  if (value === 'success' || value === 'fail' || value === 'cancel') return value;
  throw new NotFoundException('Not found');
}

/** Payment links for a customer's due (staff, authenticated). */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('customers/:id/payment-links')
export class PaymentLinksController {
  constructor(private readonly payments: PaymentsService) {}

  /** Opens a gateway session for up to the customer's current balance. */
  @Post()
  @RequirePermission('due:collect')
  @ApiBody({ schema: toOpenApiSchema(createPaymentLinkRequestSchema, 'input') })
  @ApiCreatedResponse({ schema: toOpenApiSchema(paymentIntentSchema) })
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('id', customerId) id: string,
    @Body(new ZodValidationPipe(createPaymentLinkRequestSchema)) body: CreatePaymentLinkRequest,
  ): Promise<PaymentIntent> {
    return this.payments.createLink(auth, id, body);
  }

  @Get()
  @RequirePermission('customer:read')
  @ApiOkResponse({ schema: toOpenApiSchema(paymentIntentListResponseSchema) })
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('id', customerId) id: string,
  ): Promise<PaymentIntentListResponse> {
    return this.payments.listForCustomer(auth, id);
  }
}

/**
 * Public endpoints for payers and gateways. None of them trusts its input: every
 * payment is confirmed with the provider's validation API before it is recorded.
 */
@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /** What is being paid, to whom, and whether it has been paid. */
  @Get('intents/:tranId')
  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit('paymentPublic')
  @ApiOkResponse({ schema: toOpenApiSchema(publicPaymentIntentSchema) })
  intent(@Param('tranId') tranId: string): Promise<PublicPaymentIntent> {
    return this.payments.publicIntent(tranId);
  }

  /** Server-to-server notification from the gateway (form-encoded). */
  @Post(':provider/ipn')
  @Public()
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('paymentCallback')
  @ApiExcludeEndpoint()
  async ipn(
    @Param('provider') provider: string,
    @Body() body: unknown,
  ): Promise<{ received: true }> {
    await this.payments.handleCallback(providerParam(provider), 'ipn', body);
    return { received: true };
  }

  /**
   * The payer's browser, posted back by the gateway. A success is validated with
   * the provider like an IPN (whichever arrives first records the payment); then
   * the browser is sent to the web app's result page, which shows the real status.
   */
  @Post(':provider/return/:kind')
  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit('paymentCallback')
  @ApiExcludeEndpoint()
  async browserReturn(
    @Param('provider') provider: string,
    @Param('kind') kind: string,
    @Body() body: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const name = providerParam(provider);
    const outcome = returnKind(kind);
    try {
      await this.payments.handleCallback(name, outcome, body);
    } catch {
      // The result page shows the intent's real status either way.
    }
    const tranId = sanitizeCallbackFields(body).tran_id ?? null;
    res.redirect(303, this.payments.resultUrl(tranId, outcome));
  }

  /**
   * The mock gateway's pay / fail / cancel buttons (mock provider only). A success
   * sends the IPN to our own handler, as a real gateway would, and returns the
   * fields the payer's browser posts to the return URL.
   */
  @Post('mock/:tranId/complete')
  @Public()
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('paymentPublic')
  @ApiExcludeEndpoint()
  async mockComplete(
    @Param('tranId') tranId: string,
    @Body(new ZodValidationPipe(mockGatewayOutcomeSchema)) body: MockGatewayOutcome,
  ): Promise<{ returnUrl: string; fields: Record<string, string> }> {
    if (!(this.provider instanceof MockPaymentProvider)) {
      throw new NotFoundException('Not found');
    }
    const result = await this.provider.complete(tranId, body.outcome);
    if (!result) throw new NotFoundException('Payment not found');
    if (body.outcome === 'success') {
      await this.payments.handleCallback('mock', 'ipn', result.fields);
    }
    return { returnUrl: result.session.urls[body.outcome], fields: result.fields };
  }
}
