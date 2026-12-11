/**
 * Validation messages are stable keys, not English text, so each client can
 * translate them. The API maps them to English for its error responses; the web
 * app translates them with its own catalogue.
 */
export const VALIDATION_MESSAGES_EN = {
  'validation.required': 'Required',
  'validation.tooLong': 'Too long',
  'validation.email': 'Enter a valid email address',
  'validation.phone': 'Enter a valid Bangladeshi mobile number',
  'validation.passwordMin': 'Use at least 10 characters',
  'validation.passwordMax': 'Use at most 128 characters',
  'validation.passwordSame': 'Choose a password different from the current one',
  'validation.sku': 'Use 1–40 letters, digits, dots, dashes or underscores',
  'validation.barcode': 'Use 4–64 letters, digits or dashes',
  'validation.wholeNumber': 'Must be a whole number',
  'validation.nonNegative': 'Cannot be negative',
  'validation.positive': 'Must be more than zero',
  'validation.nonZero': 'Cannot be zero',
  'validation.tooLarge': 'Too large',
  'validation.reasonRequired': 'Give a reason (at least 3 characters)',
  'validation.noChanges': 'Nothing to change',
  'validation.emptyCart': 'Add at least one item',
  'validation.duplicateProduct': 'Each product can appear only once; change its quantity instead',
  'validation.idempotencyKey': 'Send an Idempotency-Key header (8–100 letters, digits, - or _)',
  'validation.date': 'Use a date like 2026-11-27',
  'validation.time': 'Use a time like 08:00',
  'validation.dateFuture': 'Choose today or an earlier date',
  'validation.paymentShort': 'The amount received is less than the total',
  'validation.reference': 'Use letters, digits, spaces, dots, dashes or slashes',
  'validation.onePaymentForm': 'Send either payment or payments, not both',
  'validation.duplicatePaymentMethod': 'Use each payment method at most once',
  'validation.paymentsMismatch': 'The payments must add up to the total',
  'validation.customerRequired': 'Choose a customer for a sale with a due amount',
  'validation.dateRange': 'The end date must not be before the start date',
  'validation.onlineMin': 'Online payments must be at least ৳10.00',
} as const;

export type ValidationMessageKey = keyof typeof VALIDATION_MESSAGES_EN;

export function isValidationMessageKey(value: string): value is ValidationMessageKey {
  return Object.hasOwn(VALIDATION_MESSAGES_EN, value);
}

/** English text for a key; any other message is returned unchanged. */
export function validationMessageEn(message: string): string {
  return isValidationMessageKey(message) ? VALIDATION_MESSAGES_EN[message] : message;
}
