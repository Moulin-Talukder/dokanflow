import type { ApiErrorCode } from '@dokanflow/shared';
import type { MessageKey } from '@/i18n/messages/en';
import type { TranslateFn } from '@/i18n/translate';
import { ApiRequestError } from './api-error';

/**
 * A user-facing message for a failed request. `byCode` maps API error codes (e.g.
 * INSUFFICIENT_STOCK) and `byStatus` maps statuses to page-specific messages;
 * codes win, because several errors share a status (409).
 */
export function errorMessage(
  error: unknown,
  t: TranslateFn,
  byStatus: Partial<Record<number, MessageKey>> = {},
  byCode: Partial<Record<ApiErrorCode, MessageKey>> = {},
): string {
  if (error instanceof ApiRequestError) {
    const code = error.body?.error.code;
    const byErrorCode = code ? byCode[code] : undefined;
    if (byErrorCode) return t(byErrorCode);
    const specific = byStatus[error.status];
    if (specific) return t(specific);
    if (code === 'DEMO_ACCOUNT_RESTRICTED') return t('demo.restricted');
    if (error.status === 401) return t('error.sessionExpired');
    if (error.status === 403) return t('error.forbidden');
    if (error.status < 500 && error.body) return error.body.error.message;
    return t('common.unexpectedError');
  }
  if (error instanceof TypeError) return t('common.networkError');
  return t('common.unexpectedError');
}

/** Field-level messages from a VALIDATION_FAILED response, keyed by field path. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiRequestError) || error.body?.error.code !== 'VALIDATION_FAILED') {
    return {};
  }
  return Object.fromEntries((error.body.error.issues ?? []).map((i) => [i.path, i.message]));
}
