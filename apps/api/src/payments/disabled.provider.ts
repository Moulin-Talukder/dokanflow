import {
  type CreateSessionResult,
  type PaymentProvider,
  PaymentProviderError,
  type ValidationResult,
} from './payment-provider.js';

/** Online payments are turned off: no link can be made, and no callback is believed. */
export class DisabledPaymentProvider implements PaymentProvider {
  readonly name = 'disabled';

  createSession(): Promise<CreateSessionResult> {
    return Promise.reject(new PaymentProviderError('Online payments are turned off'));
  }

  validate(): Promise<ValidationResult> {
    return Promise.resolve({ valid: false, reason: 'online payments are turned off' });
  }
}
