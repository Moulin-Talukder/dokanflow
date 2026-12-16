import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { CSRF_HEADER, IDEMPOTENCY_HEADER } from '@dokanflow/shared';
import type { Express, NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { ApiEnv } from './config/env.js';

export const API_PREFIX = 'api';

/**
 * Applies global HTTP configuration. Shared by main.ts and the integration tests,
 * so tests exercise the same setup as production.
 */
export function configureApp(app: INestApplication, env: ApiEnv): void {
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix(API_PREFIX);
  // Only the proxies we run may say who the client is; see TRUSTED_PROXY_HOPS.
  (app.getHttpAdapter().getInstance() as Express).set('trust proxy', env.TRUSTED_PROXY_HOPS);
  app.use(
    helmet({
      // JSON and file downloads need nothing from a browser. Swagger's page does.
      contentSecurityPolicy: env.API_DOCS_ENABLED
        ? undefined
        : {
            useDefaults: false,
            directives: {
              defaultSrc: ["'none'"],
              baseUri: ["'none'"],
              formAction: ["'none'"],
              frameAncestors: ["'none'"],
            },
          },
      // This host only: other subdomains may not be ready for https.
      strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: false },
    }),
  );
  // Answers are personal; no proxy or browser cache may keep them.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableCors({
    origin: env.API_CORS_ORIGINS,
    credentials: true,
    allowedHeaders: [
      'content-type',
      'authorization',
      CSRF_HEADER,
      IDEMPOTENCY_HEADER,
      'x-request-id',
    ],
    exposedHeaders: ['x-request-id', 'idempotent-replayed'],
  });
  app.enableShutdownHooks();

  if (!env.API_DOCS_ENABLED) return;
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('DokanFlow API')
      .setDescription('Multi-tenant POS and inventory API')
      .setVersion('0.2.0')
      .addBearerAuth()
      .addCookieAuth('dokanflow_rt')
      .build(),
  );
  SwaggerModule.setup(`${API_PREFIX}/docs`, app, document, {
    jsonDocumentUrl: `${API_PREFIX}/docs-json`,
  });
}
