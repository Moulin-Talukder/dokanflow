import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { ApiEnv } from '../config/env.js';
import { RedisService } from '../infra/redis.service.js';
import { DisabledPaymentProvider } from './disabled.provider.js';
import { MockPaymentProvider } from './mock.provider.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider.js';
import { PaymentLinksController, PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { SslcommerzSandboxProvider } from './sslcommerz.provider.js';

/** The provider is chosen by PAYMENT_PROVIDER, validated at boot (mock is refused in production). */
function createProvider(config: ApiEnv, redis: RedisService): PaymentProvider {
  if (config.PAYMENT_PROVIDER === 'disabled') return new DisabledPaymentProvider();
  if (config.PAYMENT_PROVIDER === 'sslcommerz') {
    const storeId = config.SSLCOMMERZ_STORE_ID;
    const storePassword = config.SSLCOMMERZ_STORE_PASSWORD;
    if (!storeId || !storePassword) throw new Error('SSLCommerz credentials are missing');
    return new SslcommerzSandboxProvider({ storeId, storePassword });
  }
  return new MockPaymentProvider(
    {
      get: (key) => redis.client.get(key),
      set: async (key, value, ttlSeconds) => {
        await redis.client.set(key, value, 'EX', ttlSeconds);
      },
    },
    config.WEB_PUBLIC_URL,
  );
}

@Module({
  controllers: [PaymentLinksController, PaymentsController],
  providers: [
    PaymentsService,
    {
      provide: PAYMENT_PROVIDER,
      inject: [APP_CONFIG, RedisService],
      useFactory: createProvider,
    },
  ],
})
export class PaymentsModule {}
