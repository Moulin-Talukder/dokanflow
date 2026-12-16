# Local development

## Prerequisites

- Node.js 24.15 or later (`nvm use` reads `.nvmrc`). `pnpm install` refuses older versions (`engineStrict`); the API needs `node:crypto` Argon2 (Node 24.7+) and checks for it at startup
- pnpm through Corepack: `corepack enable` (the version is pinned by `packageManager` in `package.json`)
- Docker with Compose v2. On WSL, enable Docker Desktop's WSL integration for your distro

## First run

```bash
cp .env.example .env        # local-only placeholder values
pnpm install
pnpm infra:up               # Postgres 18, Redis 8 and Mailpit, waits until healthy
pnpm db:deploy              # apply migrations as the schema owner
pnpm db:test:deploy         # migrate the separate integration-test database
pnpm dev                    # web :3000, api :4000, worker
```

Then open:

- http://localhost:3000: the web app, showing live API, Postgres and Redis status
- http://localhost:4000/api/health: readiness (503 if the database or Redis is down; the API's log says which)
- http://localhost:4000/api/health/live: liveness
- http://localhost:8025: Mailpit, the inbox for every email sent in development
- http://localhost:4000/api/docs: Swagger UI (`/api/docs-json` for the raw OpenAPI document)

The Postgres container runs `infra/postgres/bootstrap.sql` on its **first** start. That script creates the `dokanflow` (owner) and `app_user` (runtime) roles, the `dokanflow` development database and the `dokanflow_test` integration-test database. If you change the passwords in `.env` later, recreate the volume with `docker compose down -v`.

**Upgrading a volume created before the test database existed:** run `pnpm infra:up` (this recreates the Postgres container with the new mount; the data volume is kept), then `pnpm db:test:create && pnpm db:test:deploy`. Both commands are safe to repeat.

## The demo shop

```bash
pnpm demo:seed              # after pnpm db:deploy; safe to re-run (stops if it exists)
```

This creates **Rahman General Store** (and a small second shop) for `demo@example.com` / `dokanflow-demo`: 20 products with stock, 8 customers with credit limits, about 400 sales over the last 30 days (cash, card, bKash and dues), due collections, a restock and one voided sale. The seed runs the API's own services, so every rule and database trigger applies, then moves the timestamps back with the schema-owner connection (`MIGRATION_DATABASE_URL`). Set `NEXT_PUBLIC_DEMO_ENABLED=true` to show the demo login on `/login` and "Try the demo" on the landing page.

The demo account cannot change its password, manage staff or create shops (see docs/SCHEMA.md).

The seed also saves a **snapshot** of both shops. With `DEMO_ENABLED=true`, the worker puts them back to it every `DEMO_RESET_HOURS` hours (default 6, on a fixed grid from midnight UTC). The reset is one transaction, keeps every id, user and login session, and moves the dates so the last day is today again. `pnpm demo:seed --refresh` rebuilds the data and the snapshot in place: run it after changing the seed, or when a migration adds a required column to a table in the snapshot.

## Background jobs

`apps/worker` makes invoice PDFs, calculates daily reports, sends emails and resets the demo shop. `pnpm dev` starts it with everything else.

**What is due is decided from Postgres, not Redis.** A scheduler step compares what should exist by now (yesterday's report once the shop's report time has passed, a demo reset for the current slot) with what does, and adds jobs for the difference. Missed runs catch up, and running it twice changes nothing. It also re-adds jobs for anything that has been `pending` for over a minute, for example because Redis was down when it was requested.

There are two ways to run it. They use the same queues and can even overlap.

| Mode         | Command                                                          | Use it when                                                    |
| ------------ | ---------------------------------------------------------------- | -------------------------------------------------------------- |
| Long-running | `pnpm --filter @dokanflow/worker start` (after `pnpm build`)     | the host can keep a process running. PDFs take a second or two |
| One-shot     | `pnpm jobs:run-once`, or `node apps/worker/dist/once.js` in cron | the host only offers cron (typical shared hosting)             |

The long-running worker runs the scheduler step every `SCHEDULER_INTERVAL_SECONDS` (default 60). On SIGTERM or Ctrl+C it stops taking jobs, waits up to 30 seconds for running ones, and exits.

The one-shot command runs the scheduler step once, works through every job that can run now (including jobs those jobs add), and exits. It stops taking jobs after `RUN_ONCE_MAX_SECONDS` (default 240). A failed job's retry waits for a later run. It exits with 1 only if it could not run at all. A crontab line for every 5 minutes:

```cron
*/5 * * * * cd /path/to/dokanflow && node apps/worker/dist/once.js >> /path/to/worker.log 2>&1
```

With `--if-queued` the command only asks Redis whether a job is waiting, and exits without touching Postgres if none is. Use it for frequent runs between less frequent full ones when the database is billed by the hour, as on Neon (see [DEPLOY_CPANEL.md](DEPLOY_CPANEL.md)).

In this mode a requested PDF or report waits for the next run. The web app waits up to 45 seconds and then asks the user to try again in a minute.

**Retries and failures.** A job is tried `JOB_ATTEMPTS` times (default 5) with a delay that doubles from `JOB_BACKOFF_MS` (default 5 s). Every failed attempt is recorded in `failed_jobs` with its error; `exhausted` means no retry is left and `resolved_at` that a later attempt worked. The table has Row Level Security, so read it as a superuser:

```bash
docker compose exec postgres psql -U postgres -d dokanflow -c "SELECT last_failed_at, queue, name, attempts, exhausted, error FROM failed_jobs WHERE resolved_at IS NULL ORDER BY last_failed_at DESC LIMIT 20"
```

**Email** goes through SMTP (`SMTP_*`, `EMAIL_FROM`). The defaults reach Mailpit. `EMAIL_ENABLED` is on by default except in production; when it is off, waiting emails are marked `skipped`. An email is sent at most once: if the connection breaks after the message was handed over, it is marked `uncertain` in `email_deliveries` and not sent again.

**Files** are stored under `STORAGE_DIR` (default `var/storage`), which the API and the worker must both reach. To keep them elsewhere, implement `FileStorage` (`packages/server/src/storage.ts`) and provide it in `apps/api/src/jobs/jobs.module.ts` and `apps/worker/src/worker.ts`.

## Screenshots

With the demo shop and the app running (`pnpm dev`, or a production build):

```bash
node apps/web/scripts/screenshots.ts --base=http://localhost:3000 --out=docs/screenshots --public=apps/web/public/screenshots
```

It captures every main screen in light and dark mode (`--sizes=desktop,tablet,mobile` for the responsive checks) and refreshes the landing-page images.

## Integration tests and the test database

Integration tests run against `dokanflow_test` and Redis database index 1. They never use the development database:

- They read only `TEST_DATABASE_URL`, `TEST_MIGRATION_DATABASE_URL` and `TEST_REDIS_URL`. There is no fallback to `DATABASE_URL` or `REDIS_URL`.
- Before connecting, they refuse to run if the database name does not end in `_test`, if it is the same database as `DATABASE_URL` or `MIGRATION_DATABASE_URL`, or if the test Redis database is the same as `REDIS_URL`.
- After connecting, they ask Postgres for `current_database()` and stop unless it ends in `_test`.
- `pnpm db:test:deploy` applies migrations only to a database whose name ends in `_test`.

Tests create their own uniquely named data and do not clean it up, so the test database grows over time. Reset it whenever you like: `docker compose exec postgres dropdb -U postgres dokanflow_test && pnpm db:test:create && pnpm db:test:deploy`.

## Everyday commands

| Command                 | What it does                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm check`            | format check, lint, type-check and unit tests (what CI's first job runs, minus build)             |
| `pnpm test`             | unit tests, with no infrastructure needed                                                         |
| `pnpm test:integration` | tests against the test database and test Redis (run `pnpm infra:up && pnpm db:test:deploy` first) |
| `pnpm build`            | builds every package and app                                                                      |
| `pnpm format`           | applies Prettier formatting                                                                       |
| `pnpm db:migrate`       | creates and applies a new migration after editing `packages/db/prisma/schema.prisma`              |
| `pnpm db:test:create`   | creates `dokanflow_test` in an existing local Postgres volume (idempotent)                        |
| `pnpm db:test:deploy`   | applies migrations to the test database (refuses names without `_test`)                           |
| `pnpm db:generate`      | regenerates the Prisma client (build, typecheck and test do this automatically)                   |
| `pnpm jobs:run-once`    | processes everything that is due, then exits (for cron; see Background jobs)                      |
| `pnpm demo:seed`        | creates the public demo shop (idempotent; see below)                                              |
| `pnpm infra:down`       | stops containers (data volumes are kept)                                                          |

## How the pieces fit together

- **ESM everywhere.** Every package is `"type": "module"` and compiles with `module: NodeNext`, so relative imports need a `.js` extension. `apps/web` is the exception and uses Next's bundler resolution.
- **Workspace packages are built to `dist/`.** Turborepo runs `^build` before dependants' `typecheck`, `lint`, `test` and `dev`.
- **One `.env` at the repo root.** The API, worker, Prisma config, Next config and integration tests all load it if it exists. Variables that are already set take precedence, which is how CI and production configure things.
- **API tests run through SWC** (`unplugin-swc`). Vite's default transformer doesn't emit the decorator metadata that Nest's dependency injection needs.

## Trying the auth flows (Phase 2)

1. Open http://localhost:3000/register and create a business. You land on the app home as its owner.
2. Go to **Staff** and add a cashier with a mobile number (for example `01712345678`) and a temporary password.
3. In a private window, log in at http://localhost:3000/login with the mobile number. You are sent to **Change your password** and cannot use anything else until you do.
4. As the owner, reset the cashier's password from the staff list. The cashier's open session ends on its next request.
5. On the home page, create a second business, then switch between shops with the menu in the header.

Swagger (http://localhost:4000/api/docs) documents every endpoint. Endpoints that use the refresh cookie (`/auth/refresh`, `/auth/logout`, `/auth/switch-tenant`) also require the header `x-dokanflow-csrf: 1`.

## Trying the background jobs (Phase 6)

1. Open a sale and choose **Download PDF** or **Download 80 mm PDF**.
2. Go to **Reports**, choose a day and run the report. The email appears at http://localhost:8025.
3. Change the report time or turn an email off under **Schedule and emails**.
4. For a demo reset, set `DEMO_ENABLED=true` and `DEMO_RESET_HOURS=1`, change something in the demo shop, and wait for the next full hour.

## Troubleshooting

- **`Could not connect to Postgres using DATABASE_URL`**: run `pnpm infra:up` and `pnpm db:deploy`.
- **`DATABASE_URL connects as "...", which bypasses Row Level Security`**: the API must connect as `app_user`. Use `MIGRATION_DATABASE_URL` only for migrations.
- **The web build fails with a ZodError on `NEXT_PUBLIC_API_URL`**: create `.env` from `.env.example`, or set the variable.
- **`Invalid environment configuration: JWT_ACCESS_SECRET`**: an `.env` created before Phase 2 lacks the auth settings. Copy the Auth section from `.env.example`, and generate a secret with `openssl rand -base64 48`.
- **`DeprecationWarning: Calling client.query() when the client is already executing a query`** (for example during `pnpm demo:seed`): a known limitation of Prisma 7.10, not our code. Reading a sale with its cashier, voider and customer (`packages/server/src/sale.ts`) inside a transaction makes Prisma load those relations in parallel on the transaction's one connection. node-postgres 8 queues them, so results are correct. node-postgres 9 will refuse it, but `@prisma/adapter-pg` 7.10 requires `pg@^8`, so it cannot be installed by accident. Check again when upgrading Prisma. The deployed apps hide deprecation warnings.
- **Logged out when opening many tabs at once**: this should not happen. Refreshes are serialized across tabs with the Web Locks API. If it does, check that the browser supports `navigator.locks`; reuse of a rotated refresh token deliberately ends the session.
