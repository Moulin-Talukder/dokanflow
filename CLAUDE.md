# DokanFlow

Multi-tenant POS and inventory SaaS for small Bangladeshi retail businesses (dokan = shop). It covers point of sale, stock, invoicing and customer due (baki) tracking. This is a portfolio-quality project, so build it to production standards.

## Stack

- **Monorepo:** pnpm workspaces + Turborepo
  - `apps/web`: Next.js (App Router), TypeScript, TanStack Query, React Hook Form, Zod
  - `apps/api`: NestJS REST API, Swagger/OpenAPI, Prisma, PostgreSQL
  - `apps/worker`: BullMQ workers (Node/TypeScript, shares Prisma and config with the API)
  - `packages/shared`: Zod schemas, DTO types, enums, money helpers and permission maps shared by web, api and worker
  - `packages/db`: Prisma schema, migrations, generated client and the `createPrismaClient` factory (used by api and worker)
  - `packages/server`: server-side code shared by the API and the worker (job queues, file storage, sale and report reads, demo snapshots). Never import it from the web app
- **Data:** PostgreSQL (with Row Level Security) and Redis (cache, rate limiting, BullMQ)
- **Local dev:** Docker Compose (postgres, redis, plus the apps if wanted)
- **CI:** GitHub Actions (lint, type-check, test, build)
- Use current stable versions. Check installed versions and the official docs before relying on any API you are unsure of.

### Pinned versions and why

- **TypeScript 6.0.x:** typescript-eslint does not support TypeScript 7 yet.
- **ESLint 9:** eslint-config-next's React, import and jsx-a11y plugins do not support ESLint 10 yet.
- **Prisma 7.10.x:** stable. The `prisma` CLI's `latest` dist-tag points at an 8.0 release candidate.
- **NestJS 12** (ESM-only), **Next.js 16**, **BullMQ 6**, **ioredis 6**, **Zod 4**, **Vitest 5**.
- pnpm enforces a minimum release age. Prefer the previous patch release over adding `minimumReleaseAgeExclude` entries.
- **Node 24.15+** (`engines`, enforced by `engineStrict` in `pnpm-workspace.yaml`). Password hashing uses `node:crypto` Argon2, added in Node 24.7; the API checks for it at startup. Phase 8 Dockerfiles must use a `node:24` image at 24.15 or later.

### Commands

`pnpm check` (format, lint, type-check, unit tests) · `pnpm build` · `pnpm test:integration` (needs `pnpm infra:up && pnpm db:test:deploy`; uses only the `*_test` database via `TEST_*` variables) · `pnpm db:migrate` · `pnpm dev`. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). The planned schema is in [docs/SCHEMA.md](docs/SCHEMA.md).

### Code conventions established in Phase 1

- ESM with `NodeNext`: relative imports use `.js` extensions (except `apps/web`, which uses bundler resolution).
- API env is validated by `parseApiEnv` (`apps/api/src/config/env.ts`) and injected with `@Inject(APP_CONFIG)`. Never read `process.env` inside feature code.
- Request input is validated with `new ZodValidationPipe(schemaFromShared)`. Errors are rendered by `ApiExceptionFilter` in the `apiErrorSchema` shape, including `requestId`.
- API unit tests run through SWC (`unplugin-swc`) for decorator metadata. Integration tests are `test/**/*.int.test.ts` and use real Postgres and Redis.

### Code conventions established in Phase 2

- **Tenant-scoped queries** go through `withDbContext(prisma.client, { tenantId, userId }, (tx) => ...)` from `@dokanflow/db`. It sets `app.tenant_id`/`app.user_id` transaction-locally. Without it, RLS hides every tenant row (fails closed).
- **Every route requires a valid access token** unless marked `@Public()`. Global guards run in order: `JwtAuthGuard` → `TenantContextGuard` (re-reads the membership from the DB on every request) → `PermissionsGuard`. Protect routes with `@RequirePermission('x:y')`, using permissions from `ROLE_PERMISSIONS` in `packages/shared`. Read the caller with `@CurrentAuth()`.
- **The first-login gate:** routes return 403 `PASSWORD_CHANGE_REQUIRED` while a temporary password is in use, unless marked `@AllowWhilePasswordChangeRequired()`.
- **CSRF:** endpoints that read the refresh cookie use `@UseGuards(CsrfGuard)` (custom header plus Origin check).
- **Global tables** (`users`, `tenants`, `refresh_tokens`) are touched only by the auth, tenant and staff services. Never return `password_hash` or `token_hash`.
- **Validation messages** in shared Zod schemas are keys (`validation.*`). The API maps them to English; the web app translates them.
- **Web text** always goes through `useT()` (or `createTranslator` on the server) with keys in `apps/web/src/i18n/messages/en.ts`. Never hard-code UI strings.
- **Web API calls** go through `useAuth().client.request(...)`. The access token is kept in memory only, and refreshes are single-flight and serialized across tabs.
- **Sessions:** access tokens carry `sid`; `TenantContextGuard` rejects tokens whose `auth_sessions` row is revoked or expired. To end someone's access, revoke sessions (in the same transaction as the change that requires it); never compare timestamps.
- **Never use a shop id from the request as RLS context.** Check membership with `MembershipLookup.findOwn()` (user context only) first.
- **Password hashing** goes through the `PasswordHasher` service (concurrency-capped), never the raw functions.
- **Rate-limited endpoints** use `@UseGuards(RateLimitGuard)` with `@RateLimit('<policy>')` from `RATE_LIMIT_POLICIES`. Login and register also require the CSRF header.

### Code conventions established in Phase 3

- **Stock only changes by inserting `stock_movements`.** The database trigger applies it to `stock_levels` (read-only for `app_user`) and refuses negative stock. Before inserting, lock the product row (`FOR NO KEY UPDATE`) and pre-check with `applyStockDelta` from `@dokanflow/shared` for a clean 409; map trigger errors with `mapInventoryDbError`.
- **Money and quantities cross the API as integers** (poisha, basis points, base units). Convert user input only with the shared helpers (`parseTakaToPoisha`, `parsePercentToBasisPoints`, `parseDisplayQuantity`) and display with `formatPoisha` / `formatDisplayQuantity`. Never use floats.
- **Stock is per branch, but the API uses the shop's default branch** (`defaultBranchId`) until branch management exists.
- **List endpoints** return `{ items, page, pageSize, total }` (`paginatedSchema`), with `pageSize` capped at `PAGE_SIZE_MAX`.
- **Web catalogue queries** use keys from `catalogKey(tenantId, ...)`, so switching shops never shows another shop's cached data.

### Code conventions established in Phase 4

- **Sale arithmetic lives only in `calculateSale` (`@dokanflow/shared`).** The POS uses it for live totals; the API recomputes with it from locked current prices and never trusts client totals. Database triggers re-check the totals at commit.
- **Idempotent writes** take `@IdempotencyKey()` and use `claimIdempotencyKey` / `completeIdempotencyKey` inside the same transaction; replays answer 200 via `markReplay`. Web clients send `Idempotency-Key` (`IDEMPOTENCY_HEADER`) with one key per attempt.
- **Financial rows are immutable.** Correct a sale by voiding it (`sale_void` movements), never by updating or deleting rows.
- **Errors that concern specific fields** carry `issues` (e.g. `lines.2.quantity`) on `ApiHttpException`, so the UI can point at the right line.

### Code conventions established in Phase 5

- **Customer balances only change by inserting `customer_ledger_entries`.** The trigger applies them to `customer_balances` (read-only for `app_user`) and refuses overpayment. Lock the customer row (`FOR NO KEY UPDATE`) before checking a balance; in a sale, lock products first, then the customer.
- **Payments at the POS go through `resolveSalePayments`** and credit limits through `checkCreditLimit` (`@dokanflow/shared`). A due always needs a customer; overriding a limit needs `sale:credit-override` and a reason.
- **Online payments are recorded only by `PaymentsService.confirm`**, after `PaymentProvider.validate` and a match on tran_id, amount and currency. Never trust a redirect or callback body. Provider calls happen outside database transactions.
- **Callbacks find their intent** through `app.payment_tran_id` (read-only lookup policy), then switch to the intent's tenant context for writes.
- **Inside a transaction, run queries one after another**, never `Promise.all` on `tx`: they share one connection, and node-postgres 9 rejects concurrent queries on a client. Prisma 7.10 itself loads relations in parallel inside a transaction (a deprecation warning on `pg` 8, see docs/DEVELOPMENT.md); recheck before any `pg` 9 or Prisma upgrade.
- **Provider config:** `PAYMENT_PROVIDER` (`mock` or `sslcommerz`). The SSLCommerz hosts are fixed to the sandbox in code; the mock is refused in production.

### Code conventions established in the redesign

- **Styling is Tailwind CSS v4 with shadcn/ui** (`apps/web/src/components/ui`, new-york style). Brand tokens (OKLCH, light and dark) live in `apps/web/src/app/globals.css`; use token utilities (`bg-primary`, `text-muted-foreground`, `text-warning-foreground`), never raw colours in components. Printable documents use the `paper` class so they stay light in dark mode.
- **Shared building blocks** are in `components/common` (`PageHeader`, `Section`, `StatCard`, `EmptyState`, `ListSkeleton`/`PageSkeleton`, `SearchInput`, `FilterBar`, `FilterCheckbox`, `Pagination`) and `components/form/field.tsx` (`Field`, `FieldHint`, `FieldError`, `FormMessage`). Use native selects (`NativeSelect`) in forms.
- **Dark mode** is the `.dark` class on `<html>` (next-themes, system default). Every screen must work in both themes and from 390 px wide; grids that hold tables need `grid-cols-1` so they never grow past the viewport.
- **The demo account** (`DEMO_ACCOUNT` in `packages/shared`, `users.is_demo`) is created only by `pnpm demo:seed`. Mark any endpoint that changes passwords, staff or shops with `@DeniedForDemo()`.
- **The query cache is cleared when the session's user or shop changes**, synchronously in `AuthProvider` before the new session renders. Never clear it from an effect after pages have mounted.

### Code conventions established in Phase 6

- **Jobs are added through `JobQueues`** (`@dokanflow/server`) with ids from `jobIds`, and payloads hold ids only. In the API use `JobProducer`, after the request's row is committed as `pending`.
- **Worker handlers** (`apps/worker/src/jobs`) get a `JobContext` and query only through `db.forShop(tenantId, ...)`. They parse their payload, can run twice without a second effect, and throw `UnrecoverableError` when retrying cannot help. `onExhausted` must not leave anything `pending`.
- **Scheduled work is found by comparing Postgres with what should exist** (`apps/worker/src/scheduler.ts`), never by a repeating job per shop, so the long-running worker and the one-shot command behave the same.
- **Days and times of a shop** go through `packages/shared/src/time/zone.ts` with the shop's `timezone`. Never add fixed offsets in new code.
- **Emails** are queued as `email_deliveries` rows in the transaction that causes them, with a dedupe key. Never call the mailer from anywhere but the email handler.
- **Files** go through `FileStorage` with a key fixed by their content's identity.
- **New tables with shop data** must be cleared in `app_clear_demo_shop()`, and added to the snapshot (`packages/server/src/demo-snapshot.ts`) if the demo seed fills them.

### Code conventions established for the public demo

- **Deployment** is cPanel with Passenger, Neon and Upstash: [docs/DEPLOY_CPANEL.md](docs/DEPLOY_CPANEL.md). Bundles are built locally by `tools/cpanel` (`pnpm cpanel:*`). Keep production dependencies free of native modules; the build refuses them.
- **The database is reached through a transaction-mode pooler.** Use no session state (`SET` without `LOCAL`, session advisory locks, `LISTEN`); only migrations use the direct address.
- **Settings files** are loaded with `loadEnvFile()` (`@dokanflow/server`). `.env.cpanel` and `dist-cpanel/` hold real secrets and are ignored by git.
- **Client IPs** come from `req.ip` only (`TRUSTED_PROXY_HOPS`). Never read `X-Forwarded-For` or another header.
- **Request logs** use the allow-list serializer in `apps/api/src/common/request-log.ts`. Never log all headers: Passenger passes environment variables in one.
- **`app_user` has column-level UPDATE on `users` and none on `tenants`.** A feature that must write another column needs a migration granting it.
- **Redis commands and database wake-ups are limited** by the free plans: avoid polling, in the browser too.

## Core rules (non-negotiable)

1. **Strict TypeScript.** `strict: true` everywhere, no `any`. Use `unknown` and narrow it.
2. **Tenant isolation.** Every business table has `tenant_id`. Enforce isolation in two layers:
   - In the application: tenant context comes from the authenticated session, never from client input.
   - In PostgreSQL: RLS policies on every business table, with `FORCE ROW LEVEL SECURITY`.
   - Tests must show that tenant A cannot read or write tenant B's data, at both the API level and the raw DB level.
3. **Roles:** `owner`, `manager`, `cashier`. Permissions are enforced on the server. The UI only hides controls as a convenience.
4. **Money** is stored as an integer number of **poisha** (1 BDT = 100 poisha). Never use floats for money. Format only at the edges.
5. **Stock:** every change writes a row to `stock_movements`. Stock on hand is derived from, or reconciled against, the movements.
6. **Sales:** create the sale and decrement stock in **one DB transaction with row locking**. Concurrent sales must not oversell.
7. **Idempotency:** payment callbacks and sale creation are idempotent, via a client `Idempotency-Key` and provider transaction IDs with unique constraints.
8. **Validation:** validate all input. Zod schemas live in `packages/shared` and are reused by the API through a Zod validation pipe.
9. **Secrets:** never commit secrets. Keep `.env.example` up to date. Validate config at boot and fail fast.
10. **Refresh tokens:** store only their hashes. Rotate on every use. Reuse of an already-rotated token revokes the whole token family.
11. **Payments:** sandbox mode only. Never use real credentials.

## Workflow rules

- Work only on the phase requested (see [docs/ROADMAP.md](docs/ROADMAP.md)). Do not start the next phase.
- Before coding, state the plan and any important assumptions briefly.
- Add focused tests for business logic.
- Before finishing, run lint, type-check and the relevant tests, and fix failures.
- Never claim something works without running it. If something could not be run, say so.
- End each task with: what changed, how to test it manually, and a suggested commit message.
- Do not commit or push unless asked.

## Architecture overview

```
apps/web (Next.js) ──HTTPS/JSON──▶ apps/api (NestJS) ──▶ PostgreSQL (RLS)
                                        │   ▲
                                        ▼   │
                                      Redis ◀── apps/worker (BullMQ)
```

### Tenancy and RLS

- Shared database and shared schema. Each business row carries `tenant_id` (UUID).
- The API connects as a **non-owner, non-superuser role** (`app_user`, via `DATABASE_URL`), so RLS applies. Migrations run as the owner role `dokanflow` (via `MIGRATION_DATABASE_URL`). Roles are created by `infra/postgres/bootstrap.sql`. The API refuses to boot if its role can bypass RLS.
- Each request runs its queries inside a transaction that first executes `SELECT set_config('app.tenant_id', $1, true)`. This is transaction-local, so it is safe with connection pooling. It is wrapped in a Prisma client extension or a request-scoped service so feature code cannot forget it.
- Policy shape: `USING (tenant_id = current_setting('app.tenant_id')::uuid)` with a matching `WITH CHECK`.
- Global tables (`users`, `tenants`, `refresh_tokens`) are handled explicitly. Every business table is tenant-scoped.

### Auth and RBAC

- Short-lived JWT access token and an opaque random refresh token. Only the SHA-256 hash of the refresh token is stored, together with its family ID and rotation chain.
- A `memberships(user_id, tenant_id, role)` table maps users to tenants with a role.
- NestJS guards: `JwtAuthGuard`, then `TenantContext`, then `PermissionsGuard`. A `@RequirePermission(...)` decorator checks against a role→permission map in `packages/shared`.

### Inventory and sales

- `products` (SKU, barcode, price in poisha), `stock_levels` (current quantity per product), and `stock_movements`, which is append-only and records type, quantity delta, reference and actor.
- Sale flow, all in one transaction:
  1. Check the idempotency key; if it was already used, return the stored result.
  2. Lock the involved **product** rows with `SELECT … FOR NO KEY UPDATE`, ordered by product ID to avoid deadlocks (`app_user` cannot lock `stock_levels`; see docs/SCHEMA.md).
  3. Validate that stock is available.
  4. Insert the sale and its sale items.
  5. Insert the stock movements; the `stock_movements` trigger updates `stock_levels` (the API never writes them).
  6. Allocate an invoice number from a per-tenant counter.
- Concurrency is covered by tests that fire parallel sales against a real Postgres instance.

### Customers, dues and payments

- Each customer has a ledger (`customer_ledger_entries`). The due balance is derived from the ledger, never stored as a free-floating number.
- Payment providers sit behind a `PaymentProvider` interface, with a sandbox/mock implementation. Callbacks are verified and deduplicated by `(provider, provider_txn_id)`.

### Background jobs (apps/worker)

- BullMQ queues for invoice PDF and receipt generation, low-stock alerts, due reminders and scheduled reports.
- Jobs carry `tenantId` and set the RLS context exactly as the API does. They are idempotent and retry-safe.

### Cross-cutting concerns

- Redis caching for dashboard aggregates, invalidated on writes.
- Redis-backed rate limiting, especially on auth and payment endpoints.
- An `audit_logs` table records sensitive actions (role changes, price changes, stock adjustments, voids).
- Structured logging with request IDs. Swagger docs live at `/api/docs`.

## Conventions

- Database: snake_case tables and columns, mapped to camelCase in Prisma with `@map`/`@@map`.
- IDs: UUID. Timestamps: `timestamptz`, stored in UTC and displayed in Asia/Dhaka.
- API errors use one consistent JSON shape. List endpoints are paginated.
- Tests: unit tests for pure logic. Integration tests hit a real Postgres instance in Docker or CI. Do not mock the database for RLS or concurrency tests. Integration tests must get their connections from `resolveIntegrationTestTargets()` (`@dokanflow/db/testing`), never from `DATABASE_URL`/`REDIS_URL`.

## Git push rules (always follow before every push)

Before running any `git push`, do ALL of these checks. If any check fails, STOP and tell me. Do not push.

1. Identity check: run
   git config user.name && git config user.email
   It must be exactly "Moulin Talukder" and "rock.oronno@gmail.com".
   If it is not, set it with repo-local git config and tell me.

2. Check the unpushed commits: run
   git log @{u}..HEAD --format="%h | %an <%ae> | %cn <%ce>"
   (if there is no upstream yet, use: git log origin/main..HEAD --format="%h | %an <%ae> | %cn <%ce>")
   Every author AND committer must be "Moulin Talukder <rock.oronno@gmail.com>".

3. Check for attribution: run
   git log @{u}..HEAD --format="%B" | grep -ci -E "claude|anthropic|co-authored-by"
   (if there is no upstream yet, use: git log origin/main..HEAD --format="%B" | grep -ci -E "claude|anthropic|co-authored-by")
   The result must be 0. If any unpushed commit has a "Co-Authored-By: Claude" line or any
   "Generated with Claude" text, show me which commits have it, remove it from those
   unpushed commits only, and show me the result before pushing.

4. Never add Co-Authored-By, "Generated with Claude Code", or any Claude/Anthropic
   attribution to commit messages or PR descriptions.

5. Pushing uses only my existing local git credentials (Git Credential Manager).
   GitHub API work (pull requests, checks) uses only my own gh CLI login.
   Never use any other account, token, GitHub App, or Claude account.
   If gh is not installed or not logged in, or if authentication fails, stop and tell me.
   Do not try anything else.

6. Never use `git push --force`, `--force-with-lease`, or `--all`, and never rewrite
   commits that are already pushed, unless I explicitly ask in that message.
   Push only the current branch.

7. Before pushing, show me a short summary: the branch name, the number of commits,
   and the output of checks 2 and 3. Then push.

## Merge workflow (always follow after pushing a phase branch)

1. Open a pull request into main with gh, using the PR description, with no attribution.
2. Wait for all CI checks with `gh pr checks --watch`. If any check fails, read the log with gh,
   fix the cause on the same branch, push following the push rules, and wait again. Never weaken,
   skip or delete a test. After 3 failed attempts, stop and tell me.
3. When all checks pass, merge locally with a fast-forward only: switch to main, pull, then
   `git merge --ff-only <branch>`. If a fast-forward is not possible, stop and tell me. Never use
   the GitHub merge button or `gh pr merge`, because they create commits that are not authored by me.
4. Run push checks 1 to 3 on main against origin/main, then push main.
5. Confirm with gh that the pull request shows as merged. Then delete the branch on GitHub and locally.
6. Report the PR link, the CI result, the commits merged, and the check 2 output.
