# DokanFlow Roadmap

Each phase is done when lint, type-check and tests pass, and the phase can be demonstrated manually.

## Phase 1: Foundation

- pnpm + Turborepo monorepo: `apps/web`, `apps/api`, `apps/worker`, `packages/shared`
- Strict tsconfig base, ESLint, Prettier, and a shared test setup
- Docker Compose with Postgres and Redis; `.env.example`; config validation at boot
- NestJS skeleton with health check, Swagger, global validation pipe and error filter
- Prisma setup with a migration workflow and separate DB roles (owner for migrations, `app_user` for runtime)
- Next.js skeleton with TanStack Query provider
- GitHub Actions CI: install, lint, type-check, test, build

## Phase 2: Auth, tenants and RBAC

- Tenant signup (creates a tenant plus its owner), login and logout
- JWT access tokens; hashed refresh tokens with rotation and reuse detection
- Memberships and roles (owner, manager, cashier); permission guard and decorator
- RLS infrastructure: transaction-local `app.tenant_id`, policies, and `FORCE RLS`
- Tests: cross-tenant isolation (API and raw DB), role enforcement, refresh-token rotation and reuse
- Web: login and signup pages, auth handling, and a protected layout

## Phase 3: Products and inventory

- Products with SKU, barcode, unit, price in poisha, and category
- Stock levels and the append-only `stock_movements` table (purchase, adjustment, sale, return)
- Stock adjustment endpoint (manager and above) and a movement history view
- Tests: movement bookkeeping, money helpers, permissions, tenant isolation
- Web: product list, create/edit forms, stock adjustment, movement history

## Phase 4: POS and sales

- Sale creation in one transaction with `FOR UPDATE` row locks and an idempotency key
- Line and whole-sale discounts, cash payment with change calculation (other payment methods moved to Phase 5)
- Per-tenant sequential invoice numbers; sale voids and returns (reversing movements)
- Tests: concurrent sales cannot oversell, idempotent retries, totals math in poisha
- Web: cashier POS screen (search or scan, cart, checkout) and invoice view/print

## Phase 5: Customers, dues and payment sandbox

- Customers (phone unique per shop, optional credit limit, archived not deleted) and a due ledger enforced in the database (sales on credit, due collections, voids reversing the due; balance always equals the ledger sum)
- Card, mobile wallet, due and split payments at the POS, with credit limits and an owner/manager override
- `PaymentProvider` abstraction with a mock provider and an SSLCommerz sandbox provider; callbacks confirmed through the provider's validation API and recorded exactly once
- Tests: ledger correctness under concurrency, overpayment, idempotent collection, duplicate, forged and mismatched callbacks, permissions, tenant isolation
- Web: customer list and detail, printable statement, dues list, collect-payment and payment-link flows, POS customer picker

## Phase 6: Background jobs

- Worker app with BullMQ queues: invoice PDFs, low-stock alerts, due reminders, daily summary
- Tenant-aware job context (RLS set per job); retries, backoff and idempotent handlers
- Scheduled (repeatable) jobs; basic job monitoring
- Tests: job handlers and their idempotency
- Added in this phase: daily reports page and settings, demo shop reset, one-shot mode for cron
- Deferred: reminders to customers about their dues (needs a channel customers use, such as SMS)

## Public demo on cPanel (between phases 6 and 7)

- Self-contained bundles for Passenger, cron jobs, Neon and Upstash: see [DEPLOY_CPANEL.md](DEPLOY_CPANEL.md)
- Findings of the Phase 2 security review fixed here:
  - Web security headers, with a Content-Security-Policy (8, except inline scripts)
  - `app_user` can no longer change or delete shops, delete accounts, or change an account's email, phone or demo flag (9, except password hashes)
  - Ended login sessions are deleted after a week, with their IPs and user agents (15)
  - Swagger is off in production, and `/api/health` says only whether the API is ready (17)
  - The client IP comes from the trusted proxy only (22)
  - Failed logins, rate-limit hits and refresh-token reuse are logged (23, except the audit log)

## Phase 7: Dashboard, cache, rate limiting and audit logs

- Dashboard: sales today and this month, top products, low stock, total dues
- Redis caching of aggregates with invalidation on writes
- Redis-backed rate limiting (stricter on auth and payment endpoints)
- Audit log of sensitive actions, plus an owner-only audit view
- Tests: cache invalidation, rate-limit behaviour, audit entries written
- Deferred from the Phase 2 security review:
  - **Account enumeration (7):** registration and staff creation return 409 for an existing email or phone, so anyone can probe whether an account exists. Return a neutral response (or verify ownership first) and rely on rate limits.
  - **Temporary passwords never expire (14):** add an expiry (e.g. 72 hours) after which the owner must issue a new one.
  - **Strict reuse detection on lost responses (16):** a client retry after a lost refresh response looks like reuse and ends the session. Consider a short grace window that returns the already-issued successor instead.
  - **Self-read policy in tenant-scoped queries (21):** while `app.user_id` is set, memberships queries also see the user's own memberships in other shops; a query that forgets its tenant filter mixes them in. Set `app.user_id` only where the self-read is needed, or scope the policy to requests without a tenant context.
  - **Security events in `audit_logs` (23, rest):** failed logins, rate-limit hits and refresh-token reuse are in the API's log; record them in the audit log too.

## Phase 8: Testing, deployment and README

- Fill coverage gaps; end-to-end tests of key flows (Playwright)
- Production Dockerfiles; deployment configuration and docs
- Seed and demo data
- README: architecture diagram, setup, design decisions (RLS, locking, idempotency), screenshots
- Deferred from the Phase 2 security review:
  - **Strict script policy (8, rest):** the Content-Security-Policy still allows inline scripts, because Next.js puts page data in them and the pages are prebuilt. Use nonces (and accept rendering on every request) or hashes.
  - **Password hashes (9, rest):** `app_user` can still read and write every `password_hash`. Consider a separate credentials table or a narrow login function.
  - **Email verification (18):** verify email ownership at registration, so nobody can squat another person's email. Outgoing email stays off in production until then (`EMAIL_ENABLED`).
