import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { ApiExceptionFilter } from './common/api-exception.filter.js';
import { loggedRequest } from './common/request-log.js';
import { resolveRequestId } from './common/request-id.js';
import { AppConfigModule } from './config/config.module.js';
import type { ApiEnv } from './config/env.js';
import { DocumentsModule } from './documents/documents.module.js';
import { HealthModule } from './health/health.module.js';
import { InfraModule } from './infra/infra.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { SalesModule } from './sales/sales.module.js';
import { StaffModule } from './staff/staff.module.js';
import { TenantsModule } from './tenants/tenants.module.js';

@Module({})
export class AppModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(env),
        LoggerModule.forRoot({
          pinoHttp: {
            level: env.LOG_LEVEL,
            genReqId: resolveRequestId,
            serializers: {
              req: loggedRequest,
              res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
            },
            // Probes hit health endpoints constantly; don't flood the logs with them.
            autoLogging: { ignore: (req) => req.url?.startsWith('/api/health') ?? false },
            ...(env.NODE_ENV === 'development'
              ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
              : {}),
          },
        }),
        InfraModule,
        JobsModule,
        RateLimitModule,
        AuthModule,
        HealthModule,
        TenantsModule,
        StaffModule,
        CatalogModule,
        SalesModule,
        CustomersModule,
        PaymentsModule,
        DocumentsModule,
        ReportsModule,
      ],
      providers: [{ provide: APP_FILTER, useClass: ApiExceptionFilter }],
    };
  }
}
