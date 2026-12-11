import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type DocumentInfo,
  documentSchema,
  type RequestInvoicePdf,
  requestInvoicePdfSchema,
} from '@dokanflow/shared';
import type { AuthContext } from '../auth/auth-context.js';
import { CurrentAuth, RequirePermission } from '../auth/decorators.js';
import { toOpenApiSchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { RateLimit, RateLimitGuard } from '../rate-limit/rate-limit.guard.js';
import { DocumentsService } from './documents.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('documents')
@ApiBearerAuth()
@Controller('sales')
export class InvoicePdfController {
  constructor(private readonly documents: DocumentsService) {}

  /**
   * Asks the worker for the invoice as a PDF (A4 or 80 mm). Returns at once; poll
   * GET /documents/:id until the status is `ready`, then download the file.
   */
  @Post(':id/invoice-pdf')
  @HttpCode(202)
  @RequirePermission('sale:read')
  @UseGuards(RateLimitGuard)
  @RateLimit('documentRequest')
  @ApiBody({ schema: toOpenApiSchema(requestInvoicePdfSchema, 'input') })
  @ApiResponse({ status: 202, schema: toOpenApiSchema(documentSchema) })
  request(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) saleId: string,
    @Body(new ZodValidationPipe(requestInvoicePdfSchema)) body: RequestInvoicePdf,
  ): Promise<DocumentInfo> {
    return this.documents.requestInvoice(auth, saleId, body.format);
  }
}

@ApiTags('documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get(':id')
  @RequirePermission('sale:read')
  @ApiOkResponse({ schema: toOpenApiSchema(documentSchema) })
  get(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string): Promise<DocumentInfo> {
    return this.documents.get(auth, id);
  }

  @Get(':id/file')
  @RequirePermission('sale:read')
  @ApiProduces('application/pdf')
  async file(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
  ): Promise<StreamableFile> {
    const { file, fileName } = await this.documents.open(auth, id);
    return new StreamableFile(file.stream, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
      length: file.size,
    });
  }
}
