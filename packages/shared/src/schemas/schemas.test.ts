import { describe, expect, it } from 'vitest';
import { apiErrorSchema, readinessResponseSchema } from '../index.js';

describe('readinessResponseSchema', () => {
  it('accepts a status and drops anything else', () => {
    expect(readinessResponseSchema.parse({ status: 'ok', checks: { database: 'up' } })).toEqual({
      status: 'ok',
    });
  });

  it('rejects an unknown status', () => {
    expect(readinessResponseSchema.safeParse({ status: 'degraded' }).success).toBe(false);
  });
});

describe('apiErrorSchema', () => {
  it('accepts a validation error with issues', () => {
    const body = {
      error: {
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed',
        issues: [{ path: 'name', message: 'Required' }],
        requestId: 'abc',
      },
    };
    expect(apiErrorSchema.parse(body)).toEqual(body);
  });

  it('rejects a non-error status code', () => {
    const result = apiErrorSchema.safeParse({
      error: { statusCode: 200, code: 'BAD_REQUEST', message: 'x' },
    });
    expect(result.success).toBe(false);
  });
});
