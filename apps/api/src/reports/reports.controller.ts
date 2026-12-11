import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type DailyReport,
  type DailyReportListQuery,
  dailyReportListQuerySchema,
  type DailyReportListResponse,
  dailyReportListResponseSchema,
  dailyReportSchema,
  reportDateSchema,
  type ReportSettings,
  type ReportSettingsResponse,
  reportSettingsResponseSchema,
  reportSettingsSchema,
  type RunDailyReportRequest,
  runDailyReportRequestSchema,
} from '@dokanflow/shared';
import type { AuthContext } from '../auth/auth-context.js';
import { CurrentAuth, RequirePermission } from '../auth/decorators.js';
import { toOpenApiSchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { RateLimit, RateLimitGuard } from '../rate-limit/rate-limit.guard.js';
import { ReportsService } from './reports.service.js';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('settings')
  @RequirePermission('report:read')
  @ApiOkResponse({ schema: toOpenApiSchema(reportSettingsResponseSchema) })
  settings(@CurrentAuth() auth: AuthContext): Promise<ReportSettingsResponse> {
    return this.reports.settings(auth);
  }

  @Put('settings')
  @RequirePermission('report:settings')
  @ApiBody({ schema: toOpenApiSchema(reportSettingsSchema, 'input') })
  @ApiOkResponse({ schema: toOpenApiSchema(reportSettingsResponseSchema) })
  updateSettings(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(reportSettingsSchema)) body: ReportSettings,
  ): Promise<ReportSettingsResponse> {
    return this.reports.updateSettings(auth, body);
  }

  /** Newest first. */
  @Get('daily')
  @RequirePermission('report:read')
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse({ schema: toOpenApiSchema(dailyReportListResponseSchema) })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(dailyReportListQuerySchema)) query: DailyReportListQuery,
  ): Promise<DailyReportListResponse> {
    return this.reports.list(auth, query);
  }

  /**
   * Runs the report for a day in the shop's time zone, up to and including today, and
   * emails it if the shop's daily email is on. Returns at once with status `pending`;
   * poll GET /reports/daily/:date until it changes.
   */
  @Post('daily')
  @HttpCode(202)
  @RequirePermission('report:run')
  @UseGuards(RateLimitGuard)
  @RateLimit('reportRun')
  @ApiBody({ schema: toOpenApiSchema(runDailyReportRequestSchema, 'input') })
  @ApiResponse({ status: 202, schema: toOpenApiSchema(dailyReportSchema) })
  run(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(runDailyReportRequestSchema)) body: RunDailyReportRequest,
  ): Promise<DailyReport> {
    return this.reports.run(auth, body.date);
  }

  @Get('daily/:date')
  @RequirePermission('report:read')
  @ApiParam({ name: 'date', example: '2026-12-10' })
  @ApiOkResponse({ schema: toOpenApiSchema(dailyReportSchema) })
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('date', new ZodValidationPipe(reportDateSchema)) date: string,
  ): Promise<DailyReport> {
    return this.reports.get(auth, date);
  }
}
