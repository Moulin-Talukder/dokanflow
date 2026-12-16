/** What pino-http hands to its request serializer. */
export interface LoggedRequest {
  id?: unknown;
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  raw?: { ip?: string };
}

/**
 * The parts of a request that go into the log. An allow-list: headers carry tokens and
 * cookies, and Passenger passes the variables of Apache's SetEnv (so possibly secrets) to
 * the app in a header of its own.
 */
export function loggedRequest(req: LoggedRequest) {
  return {
    id: req.id,
    method: req.method,
    url: req.url,
    ip: req.raw?.ip ?? null,
    userAgent: req.headers?.['user-agent'] ?? null,
  };
}
