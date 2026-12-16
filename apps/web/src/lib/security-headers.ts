export interface SecurityHeaderOptions {
  /** The API's base URL; the only other origin pages may talk to. */
  apiUrl: string;
  /** `next dev` needs eval and a websocket for hot reloading. */
  development: boolean;
}

/**
 * Security headers for every page. Scripts and styles may be inline because Next.js puts
 * its page data in inline scripts and pages are prebuilt, so there is no request in which
 * to create a nonce. The rest still holds: no code from other origins, no data sent
 * anywhere but the API, no framing, no plugins and no <base> or form tricks.
 */
export function securityHeaders({ apiUrl, development }: SecurityHeaderOptions) {
  const api = new URL(apiUrl);
  const https = api.protocol === 'https:';
  const csp: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", "'unsafe-inline'", ...(development ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", api.origin, ...(development ? ['ws:'] : [])],
    // The mock payment page posts the payer back to the API, as a real gateway would.
    // Browsers also apply this to the redirect that follows, which leads back here.
    'form-action': ["'self'", api.origin],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'frame-ancestors': ["'none'"],
    ...(https ? { 'upgrade-insecure-requests': [] } : {}),
  };
  return [
    {
      key: 'Content-Security-Policy',
      value: Object.entries(csp)
        .map(([name, values]) => [name, ...values].join(' '))
        .join('; '),
    },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    // This host only: other subdomains may not be ready for https.
    ...(https ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
  ];
}
