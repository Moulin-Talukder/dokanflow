import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  type CollectDueRequest,
  collectDueRequestSchema,
  type CollectDueResponse,
  collectDueResponseSchema,
  type CreateCustomerRequest,
  createCustomerRequestSchema,
  type Customer,
  type CustomerListQuery,
  customerListQuerySchema,
  type CustomerListResponse,
  customerListResponseSchema,
  customerSchema,
  type DuesListResponse,
  duesListResponseSchema,
  type DuesQuery,
  duesQuerySchema,
  type LedgerListQuery,
  ledgerListQuerySchema,
  type LedgerListResponse,
  ledgerListResponseSchema,
  type Statement,
  type StatementQuery,
  statementQuerySchema,
  statementSchema,
  type UpdateCustomerRequest,
  updateCustomerRequestSchema,
} from '@dokanflow/shared';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth-context.js';
import { CurrentAuth, RequirePermission } from '../auth/decorators.js';
import { IdempotencyKey, markReplay } from '../common/idempotency.js';
import { toOpenApiSchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { CustomersService } from './customers.service.js';

const customerId = new ParseUUIDPipe();

@ApiTags('customers')
@ApiBearerAuth()
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  /** `search` matches the name, or any spelling of the phone number. */
  @Get()
  @RequirePermission('customer:read')
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'includeArchived', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse({ schema: toOpenApiSchema(customerListResponseSchema) })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(customerListQuerySchema)) query: CustomerListQuery,
  ): Promise<CustomerListResponse> {
    return this.customers.list(auth, query);
  }

  /** Setting a credit limit needs customer:credit-limit (owners and managers). */
  @Post()
  @RequirePermission('customer:write')
  @ApiBody({ schema: toOpenApiSchema(createCustomerRequestSchema, 'input') })
  @ApiCreatedResponse({ schema: toOpenApiSchema(customerSchema) })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(createCustomerRequestSchema)) body: CreateCustomerRequest,
  ): Promise<Customer> {
    return this.customers.create(auth, body);
  }

  @Get(':id')
  @RequirePermission('customer:read')
  @ApiOkResponse({ schema: toOpenApiSchema(customerSchema) })
  get(@CurrentAuth() auth: AuthContext, @Param('id', customerId) id: string): Promise<Customer> {
    return this.customers.get(auth, id);
  }

  /** Customers are archived (`archived: true`), never deleted. */
  @Patch(':id')
  @RequirePermission('customer:write')
  @ApiBody({ schema: toOpenApiSchema(updateCustomerRequestSchema, 'input') })
  @ApiOkResponse({ schema: toOpenApiSchema(customerSchema) })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', customerId) id: string,
    @Body(new ZodValidationPipe(updateCustomerRequestSchema)) body: UpdateCustomerRequest,
  ): Promise<Customer> {
    return this.customers.update(auth, id, body);
  }

  @Get(':id/ledger')
  @RequirePermission('customer:read')
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse({ schema: toOpenApiSchema(ledgerListResponseSchema) })
  ledger(
    @CurrentAuth() auth: AuthContext,
    @Param('id', customerId) id: string,
    @Query(new ZodValidationPipe(ledgerListQuerySchema)) query: LedgerListQuery,
  ): Promise<LedgerListResponse> {
    return this.customers.ledger(auth, id, query);
  }

  /** `from` and `to` are calendar days in Asia/Dhaka, inclusive. */
  @Get(':id/statement')
  @RequirePermission('customer:read')
  @ApiQuery({ name: 'from', required: true })
  @ApiQuery({ name: 'to', required: true })
  @ApiOkResponse({ schema: toOpenApiSchema(statementSchema) })
  statement(
    @CurrentAuth() auth: AuthContext,
    @Param('id', customerId) id: string,
    @Query(new ZodValidationPipe(statementQuerySchema)) query: StatementQuery,
  ): Promise<Statement> {
    return this.customers.statement(auth, id, query);
  }

  /**
   * Collects a due, in full or in part. Requires an Idempotency-Key header; a retry
   * returns the original payment (200, Idempotent-Replayed: true). More than the
   * customer owes is refused (409 OVERPAYMENT).
   */
  @Post(':id/payments')
  @RequirePermission('due:collect')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: toOpenApiSchema(collectDueRequestSchema, 'input') })
  @ApiCreatedResponse({ schema: toOpenApiSchema(collectDueResponseSchema) })
  async collect(
    @CurrentAuth() auth: AuthContext,
    @Param('id', customerId) id: string,
    @IdempotencyKey() key: string,
    @Body(new ZodValidationPipe(collectDueRequestSchema)) body: CollectDueRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CollectDueResponse> {
    const { response, replayed } = await this.customers.collect(auth, id, key, body);
    markReplay(res, replayed);
    return response;
  }
}

@ApiTags('customers')
@ApiBearerAuth()
@Controller('dues')
export class DuesController {
  constructor(private readonly customers: CustomersService) {}

  /** Customers who owe money, largest balance first, with the shop's total outstanding. */
  @Get()
  @RequirePermission('customer:read')
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse({ schema: toOpenApiSchema(duesListResponseSchema) })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(duesQuerySchema)) query: DuesQuery,
  ): Promise<DuesListResponse> {
    return this.customers.dues(auth, query);
  }
}
