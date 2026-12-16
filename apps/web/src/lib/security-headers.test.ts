import { describe, expect, it } from 'vitest';
import { securityHeaders } from './security-headers';

const get = (options: Parameters<typeof securityHeaders>[0], name: string) =>
  securityHeaders(options).find((h) => h.key === name)?.value;

describe('securityHeaders', () => {
  const production = { apiUrl: 'https://api.example.com/api', development: false };

  it('lets pages talk only to themselves and the API', () => {
    const csp = get(production, 'Content-Security-Policy');
    expect(csp).toContain("connect-src 'self' https://api.example.com;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toContain('ws:');
  });

  it('requires https only where the API is served over https', () => {
    expect(get(production, 'Strict-Transport-Security')).toBe('max-age=31536000');
    const local = { apiUrl: 'http://localhost:4000/api', development: true };
    expect(get(local, 'Strict-Transport-Security')).toBeUndefined();
    expect(get(local, 'Content-Security-Policy')).not.toContain('upgrade-insecure-requests');
  });
});
