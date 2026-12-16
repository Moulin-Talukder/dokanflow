import { describe, expect, it } from 'vitest';
import { loggedRequest } from './request-log.js';

describe('loggedRequest', () => {
  it('logs who asked for what, and no other header', () => {
    const logged = loggedRequest({
      id: 'r1',
      method: 'GET',
      url: '/api/session',
      headers: {
        'user-agent': 'Firefox',
        authorization: 'Bearer token-value',
        cookie: 'dokanflow_rt=cookie-value',
        '!~passenger-envvars': 'ZW52LXZhbHVl',
      },
      raw: { ip: '203.0.113.9' },
    });
    expect(logged).toEqual({
      id: 'r1',
      method: 'GET',
      url: '/api/session',
      ip: '203.0.113.9',
      userAgent: 'Firefox',
    });
  });
});
