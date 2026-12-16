# Database schema design

This is the planned schema. Each roadmap phase adds only the tables it needs. The column lists show the important columns, not every index and constraint.

- **Phase 1** has no tables. It ships one migration that grants table privileges to the runtime role.
- **Phase 2** adds `users`, `tenants`, `branches`, `memberships`, `auth_sessions` and `refresh_tokens`, plus the RLS helper functions and policies.
- **Phase 3** adds `categories`, `products`, `stock_levels` and `stock_movements`, with RLS, the stock trigger and the unit-lock trigger.
- **Phase 4** adds `sales`, `sale_items`, `sale_payments`, `invoice_counters` and `idempotency_keys`, with RLS, column privileges, the void guard and deferred totals checks.

## Global conventions

| Concern       | Rule                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Naming        | snake_case tables and columns in Postgres, mapped to camelCase in Prisma (`@map`/`@@map`)                                                   |
| Keys          | `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`                                                                                             |
| Time          | `timestamptz` in UTC (`created_at`, `updated_at`), displayed in Asia/Dhaka                                                                  |
| Money         | `bigint` (or `integer`) **poisha**. No `numeric` or float money columns. Column names end in `_poisha`                                      |
| Quantity      | integer in the product's **base unit** (pieces, grams, millilitres), so loose goods stay exact                                              |
| Rates         | integer **basis points** (1 bp = 0.01%, so 7.5% VAT = `750`). Column names end in `_bp`                                                     |
| Tenancy       | every business table has `tenant_id uuid NOT NULL REFERENCES tenants(id)`                                                                   |
| Composite FKs | child rows reference `(tenant_id, id)` of the parent, so a row can never point at another tenant's row                                      |
| RLS           | every business table: `ENABLE` + `FORCE ROW LEVEL SECURITY`, with a policy `tenant_id = app_current_tenant_id()` (`USING` and `WITH CHECK`) |
| Soft delete   | `archived_at` on catalogue-style tables (products, customers). Financial records are never deleted                                          |

## Database roles

| Role        | Used by                   | Properties                                                                                |
| ----------- | ------------------------- | ----------------------------------------------------------------------------------------- |
| `dokanflow` | Prisma migrations only    | Owns the schema and every table                                                           |
| `app_user`  | API and worker at runtime | `NOSUPERUSER NOBYPASSRLS`. DML only, via default privileges. Cannot run DDL or `TRUNCATE` |

Because `app_user` neither owns the tables nor has `BYPASSRLS`, RLS policies always apply to it. `FORCE ROW LEVEL SECURITY` also covers any future owner-role access. The API refuses to start if `DATABASE_URL` connects as a role that can bypass RLS.

The global tables have no RLS, so `app_user` gets only the writes it needs there: it cannot update or delete `tenants`, cannot delete `users`, and may update only the password, session and shop-link columns of `users`.

## Row Level Security context

Every tenant-scoped query runs inside a transaction that first calls:

```sql
SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true);
```

`true` makes the settings transaction-local, so a pooled connection never carries one request's tenant into the next. Policies read the settings through two helper functions:

- `app_current_tenant_id()` returns `NULLIF(current_setting('app.tenant_id', true), '')::uuid`.
- `app_current_user_id()` does the same for `app.user_id`.

When the context is missing, both return `NULL`, every policy comparison is false, and queries return no rows. Forgetting to set the context therefore **fails closed**: it can hide data, but it cannot leak another tenant's.

## Tables by phase

### Phase 2: auth, tenants and RBAC

| Table            | RLS                                                     | Key columns                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`          | no (global identity, see below)                         | `name`, `email` unique (stored lowercased, nullable), `phone` unique (normalized E.164, nullable), `CHECK (email IS NOT NULL OR phone IS NOT NULL)`, `password_hash` (Argon2id), `must_change_password`, `password_changed_at` (informational only), `managed_by_tenant_id` (set for staff created by an owner; cleared when they start their own business), `last_tenant_id`, `status`, `is_demo` (the public demo account) |
| `tenants`        | no (global, see below)                                  | `name`, `status`, `timezone` default `Asia/Dhaka`                                                                                                                                                                                                                                                                                                                                                                            |
| `branches`       | yes                                                     | `name`, `is_default` (TRUE or NULL, never FALSE); unique `(tenant_id, is_default)` allows one default branch per tenant. Created with the tenant                                                                                                                                                                                                                                                                             |
| `memberships`    | yes, plus a self-read policy                            | `user_id`, `role` enum(`owner`,`manager`,`cashier`); unique `(tenant_id, user_id)`                                                                                                                                                                                                                                                                                                                                           |
| `auth_sessions`  | no (checked before and alongside tenant context)        | one row per login: `user_id`, `expires_at` (absolute end, fixed at login), `revoked_at`                                                                                                                                                                                                                                                                                                                                      |
| `refresh_tokens` | no (looked up by hash before any tenant context exists) | `user_id`, `tenant_id` (the session's active shop), `session_id`, `token_hash` unique (SHA-256 of the opaque token), `replaced_by_id`, `expires_at` (never later than the session's), `revoked_at`, `user_agent`, `ip`                                                                                                                                                                                                       |

**Global tables.** `users`, `tenants`, `auth_sessions` and `refresh_tokens` have no RLS because they are read before a tenant context exists (login, refresh). The API only touches them through the auth, user and tenant services, and never returns `password_hash` or `token_hash`.

**Membership policies.**

- `memberships_tenant_isolation` (all commands): `tenant_id = app_current_tenant_id()`.
- `memberships_self_read` (`SELECT` only): `user_id = app_current_user_id()`. This lets a user list their own memberships in every shop for the shop switcher. Policies of the same command are OR'd, but writes still require the tenant context.
- The tenant context only ever comes from a server-signed access token or server-side data. A shop id from a request (switch-tenant) is checked against the user's own memberships with **user context only**, before anything else.

**Sessions, rotation and reuse detection.**

- Login starts an `auth_sessions` row whose `expires_at` (`SESSION_MAX_AGE_DAYS`, default 30) never changes.
- Each successful refresh locks the presented token and its session (`FOR UPDATE`), marks the token replaced, and issues a new one in the same session that expires at `min(now + REFRESH_TOKEN_TTL_DAYS, session expires_at)`. Rotation can therefore never extend a session.
- Presenting a token that is already replaced or revoked, or whose session is revoked, is treated as theft: the whole session is revoked and the request fails with 401.
- Two tabs refreshing at the same moment with the same token would log that session out. The web app serializes refreshes across tabs to avoid this.

**Access tokens.** JWTs (HS256, 15 minutes) with `sub` (user), `tid` (active tenant) and `sid` (session). Each request re-reads the membership, the user and the session, so these take effect immediately, with no timestamp comparisons (and so no clock skew between API and database):

- removing a role or membership, or disabling a user
- logout and refresh-token reuse (the session is revoked)
- a password change or reset (all of the user's sessions are revoked in the same transaction as the password update)
- the session reaching its absolute `expires_at`

**Rate limits and password hashing.** Login, register, refresh, change-password and staff password reset are rate-limited in Redis per client IP and per identifier (normalized email or phone, session, account or target user; stored as hashes). Exceeding a limit returns 429 with `Retry-After`. If Redis is unavailable the limiter allows the request and logs it. Argon2 runs at most `PASSWORD_HASH_CONCURRENCY` (default 4) at a time with a bounded queue (`PASSWORD_HASH_QUEUE`); beyond that the API answers 503 instead of exhausting memory.

**The demo account.** `users.is_demo` marks the public demo login created by `pnpm demo:seed`. Its password is public, so the API refuses the actions that would lock other visitors out or hand over accounts: changing the password, creating staff or resetting their passwords, and creating shops (`@DeniedForDemo()`, 403 `DEMO_ACCOUNT_RESTRICTED`). Logins to it are rate-limited per IP only, since a per-account limit protects nothing when the password is public. The flag is set only by the seed, never through the API.

### Phase 3: products and inventory

| Table             | Key columns                                                                                                                                                                                                                                                                         |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `categories`      | `name`; unique `(tenant_id, name)`                                                                                                                                                                                                                                                  |
| `products`        | `name`, `sku` unique per tenant, `barcode` unique per tenant (nullable), `unit` enum(`piece`,`gram`,`ml`), `price_poisha` (shelf price **including VAT**; see the pricing rule below), `cost_poisha`, `vat_rate_bp` (nullable), `category_id`, `low_stock_threshold`, `archived_at` |
| `stock_levels`    | `branch_id`, `product_id`, `quantity` (base units, `CHECK (quantity >= 0)`); PK `(tenant_id, branch_id, product_id)`. This is the row that sales lock                                                                                                                               |
| `stock_movements` | append-only: `branch_id`, `product_id`, `type` enum(`opening`,`purchase`,`adjustment`,`sale`,`sale_void`,`return`), `quantity_delta`, `quantity_after`, `reference_type`, `reference_id`, `reason`, `actor_user_id`, `created_at`                                                   |

How the rules are enforced (implemented in Phase 3):

- **Stock changes only through movements, enforced by the database.** A `BEFORE INSERT` trigger on `stock_movements` (`apply_stock_movement`, `SECURITY DEFINER`) creates the `stock_levels` row at 0 if needed, locks it, refuses to go below zero (`insufficient_stock`), applies the delta and sets `quantity_after`. `app_user` has **no** `INSERT`, `UPDATE` or `DELETE` on `stock_levels`, and no `UPDATE` or `DELETE` on `stock_movements` (append-only), so no application bug can make the level disagree with the movements.
- **Invariant:** for each `(branch, product)`, `stock_levels.quantity` equals the sum of `stock_movements.quantity_delta`. The integration tests run the reconciliation query (`HAVING quantity <> SUM(quantity_delta)` must return no rows), including after concurrent changes.
- **Locking:** because `app_user` cannot write `stock_levels`, it also cannot `SELECT … FOR UPDATE` them (Postgres requires `UPDATE` privilege for row locks). Code that checks stock before changing it locks the **product** rows with `FOR NO KEY UPDATE` (in product-id order when there are several), then reads the levels. The trigger locks the level row as well and stays the authority. Phase 4 sales use the same pattern.
- **Movement rules (CHECK constraints):** `quantity_delta <> 0`; `opening`, `purchase`, `sale_void` and `return` add stock; `sale` removes it; `adjustment` goes either way and needs a `reason` of at least 3 characters.
- **Unit lock:** a `BEFORE UPDATE OF unit` trigger (`prevent_unit_change_after_movements`) raises `product_unit_locked` once any movement exists. The API checks first and answers 409 `UNIT_LOCKED`.
- **Composite foreign keys:** `products (tenant_id, category_id)`, `stock_levels` and `stock_movements (tenant_id, branch_id)` and `(tenant_id, product_id)` reference the parent's `(tenant_id, id)`, so nothing can point at another shop's rows.
- **SKU and archiving:** SKUs are stored uppercase (`CHECK`), so uniqueness is case-insensitive. Products are archived (`archived_at`), never deleted (`DELETE` revoked); archived products are hidden from lists by default and their stock cannot change.
- **Branches in the MVP:** stock is kept per branch, but the API always uses the shop's default branch, since branches are hidden in the UI (decision 5).
- **Movement types used so far:** stock in is recorded as `purchase`; corrections as `adjustment`. `opening`, `sale`, `sale_void` and `return` exist for later phases.
- **Low stock:** a product is low when its stock at the default branch is at or below `low_stock_threshold` (no threshold, no alert). Alerts are in-app (a filter, a banner and a home-page notice); notifications are Phase 6.

### Phase 4: POS and sales

| Table              | Key columns                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sales`            | `branch_id`, `invoice_no` (unique per tenant), `status` enum(`completed`,`voided`), `cashier_user_id`, `subtotal_poisha`, `line_discount_poisha`, `sale_discount_type`/`sale_discount_value` (as entered), `sale_discount_poisha`, `tax_poisha` (VAT contained in the total), `total_poisha`, `paid_poisha`, `due_poisha`, `voided_at`, `voided_by_user_id`, `void_reason`. nullable `customer_id` (Phase 5) |
| `sale_items`       | `sale_id`, `line_no`, `product_id`, snapshots of `product_name`, `product_sku`, `unit`, `unit_price_poisha` and `vat_rate_bp`; `quantity`, `gross_poisha`, `discount_type`/`discount_value` (as entered), `line_discount_poisha`, `sale_discount_share_poisha`, `total_poisha`, `tax_poisha`. Nothing is recalculated after the sale                                                                         |
| `sale_payments`    | `sale_id`, `method` enum(`cash`,`card`,`mobile_wallet`,`due`), `amount_poisha` (applied to the sale), `tendered_poisha` and `change_poisha` (cash only), `reference` (card and wallet, Phase 5)                                                                                                                                                                                                              |
| `invoice_counters` | `tenant_id` PK, `last_value`. `INSERT … ON CONFLICT DO UPDATE SET last_value = last_value + 1 RETURNING` inside the sale transaction                                                                                                                                                                                                                                                                         |
| `idempotency_keys` | PK `(tenant_id, scope, key)`, `request_hash` (SHA-256 of the canonical request), `resource_id` (what the request created). Scopes: `sale`, `stock-in`, `stock-adjustment`, `due-payment`                                                                                                                                                                                                                     |

How the rules are enforced (implemented in Phase 4):

- **One transaction per sale:** claim the idempotency key; lock the products `FOR NO KEY UPDATE` in id order; check stock (409 `INSUFFICIENT_STOCK`, with an issue per short line naming the product); recalculate the totals from current prices; refuse if they differ from the client's `expectedTotalPoisha` (409 `TOTAL_MISMATCH`); check the cash; allocate the invoice number; insert the sale, lines, payment and `sale` stock movements. Any failure rolls everything back, including the invoice number.
- **Invoice numbers** are sequential per shop with no gaps or duplicates: the counter row is locked until commit and rolled back with a failed sale. Shown as `INV-000123`.
- **Idempotency:** the key is claimed with `INSERT … ON CONFLICT DO NOTHING`. A concurrent request with the same key waits on the unique index until the first commits, then replays the stored result (200, `Idempotent-Replayed: true`). A key reused with a different request gets 409 `IDEMPOTENCY_KEY_REUSED`. The table stores the created resource's id rather than a response body, so a replay is always rebuilt from the database. Required for sales, stock in and adjustments.
- **Immutability:** `app_user` cannot delete sales, lines or payments, cannot update lines or payments, and may update only the void columns of `sales` (column-level `GRANT UPDATE`). A trigger refuses any change to a voided sale.
- **Totals verified at commit:** deferred constraint triggers on `sales`, `sale_items` and `sale_payments` check that every sale has at least one line, that its subtotal, discounts, total and VAT equal the sums of its lines, and that its payments add up to `paid_poisha`. CHECK constraints also hold each row together (`total = subtotal − line discounts − sale discount`, `paid + due = total`, cash `change = tendered − amount`).
- **Voids** (owners and managers, with a reason) lock the sale row `FOR UPDATE`, write one `sale_void` movement per line (restoring the exact quantities), and mark the sale voided. A second void gets 409 `ALREADY_VOIDED`, so stock is restored exactly once.
- **Payments ready for Phase 5:** methods live in `sale_payments`, and the request's `payment` is a union tagged by `method`, so adding card, mobile wallet and due (with `due_poisha` and a customer) adds variants without breaking existing clients.

#### Pricing and rounding rule

The price basis depends on the product's unit:

| `unit`  | `price_poisha` is the price of | Quantity is stored in |
| ------- | ------------------------------ | --------------------- |
| `piece` | 1 piece                        | pieces                |
| `gram`  | 1 kilogram (1000 g)            | grams                 |
| `ml`    | 1 litre (1000 ml)              | millilitres           |

**Prices include VAT.** `price_poisha` is the shelf price the customer pays, VAT included, as on Bangladeshi MRP labels. VAT is never added on top; it is extracted from the amount paid and stored for reporting.

Every money calculation uses integers only. Division always rounds **half up to the nearest poisha**, using one helper for non-negative integers:

```
round_half_up(a, b) = floor((a + floor(b / 2)) / b)
```

This rounds exactly at these points, and nowhere else:

1. **Line gross** (VAT included):
   - `piece`: `quantity × unit_price_poisha` (exact).
   - `gram`/`ml`: `round_half_up(quantity × unit_price_poisha, 1000)`.
   - Examples: 750 g at ৳120.00/kg = `round_half_up(750 × 12000, 1000)` = 9000 poisha (৳90.00). 333 g at ৳99.99/kg = `round_half_up(333 × 9999, 1000)` = 3330 poisha (৳33.30).
2. **Line net** = line gross − line discount. A line discount is an amount in poisha or a percentage of the gross (`round_half_up(gross × bp, 10000)`), and can never exceed the gross.
   - **Sale discount:** an amount, or a percentage of the sum of line nets (rounded the same way); never more than that sum. It is split across the lines in proportion to their nets by the **largest-remainder method**: each line gets `floor(discount × net / sum)`, and the leftover poisha go one each to the largest remainders (earlier lines win ties). The shares therefore add up to the sale discount exactly, and no share exceeds its line.
   - **Line total** = line net − its share of the sale discount. This is what the customer pays for the line, VAT included.
3. **Line VAT** (extracted, not added):
   - `line_net_of_vat = round_half_up(line_total × 10000, 10000 + vat_rate_bp)`
   - `tax_poisha = line_total − line_net_of_vat`
   - A product without a VAT rate has `tax_poisha = 0`.
4. **Sale totals** are plain sums of the stored line values: `total_poisha = Σ line_total`, `tax_poisha = Σ line tax`. They are never recomputed from rates, so a sale always adds up to its lines, and the VAT on the invoice equals the sum of the line VAT.

Worked VAT examples (rate 7.5% = 750 bp unless stated):

| Line total (poisha) | Rate    | Net of VAT                                  | VAT extracted |
| ------------------- | ------- | ------------------------------------------- | ------------- |
| 10750 (৳107.50)     | 750 bp  | `round_half_up(107 500 000, 10750)` = 10000 | 750           |
| 9999 (৳99.99)       | 750 bp  | `round_half_up(99 990 000, 10750)` = 9301   | 698           |
| 1000 (৳10.00)       | 1500 bp | `round_half_up(10 000 000, 11500)` = 870    | 130           |
| 1 (৳0.01)           | 750 bp  | `round_half_up(10 000, 10750)` = 1          | 0             |

The helper was checked against exact rational rounding for 200,000 random inputs. Phase 4 implements it with `bigint`-safe integers and adds unit tests for these examples and the boundary cases (exact halves, zero, rate 0, large totals).

### Phase 5: customers, dues and payments

| Table                     | Key columns                                                                                                                                                                                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `customers`               | `name`, `phone` (E.164, unique per tenant), `address`, `credit_limit_poisha` (null: no limit; 0: no credit), `archived_at`. Archived, never deleted                                                                                                                                                               |
| `customer_balances`       | PK `(tenant_id, customer_id)`, `balance_poisha` (what the customer owes; negative is store credit). Written only by the ledger trigger; read-only for `app_user`                                                                                                                                                  |
| `customer_ledger_entries` | append-only: `customer_id`, `type` enum(`sale_due`,`payment`,`sale_void`), `amount_poisha` (signed: `sale_due` > 0, others < 0), `balance_after_poisha` (set by the trigger), `sale_id` or `due_payment_id`, `allows_credit`, `note`, `actor_user_id`. Unique `(sale_id, type)` and `(tenant_id, due_payment_id)` |
| `due_payments`            | append-only: `customer_id`, `method` enum(`cash`,`card`,`mobile_wallet`,`online`), `amount_poisha` > 0, `reference`, `payment_intent_id` (online only; unique per tenant, so an intent pays once), `received_by_user_id`                                                                                          |
| `payment_intents`         | `customer_id`, `provider` (`mock`/`sslcommerz`), `tran_id` (random, globally unique, sent to the provider), `amount_poisha`, `currency` (`BDT`), `status` enum(`pending`,`succeeded`,`failed`,`cancelled`), `gateway_url`, `provider_session_key`, `val_id`, `created_by_user_id`, `completed_at`                 |
| `payment_callbacks`       | append-only log of every IPN and browser return for a known intent: `kind` (`ipn`,`success`,`fail`,`cancel`), `payload jsonb` (known fields only), `outcome` (`confirmed`, `already_confirmed`, `not_valid`, `rejected_mismatch`, …)                                                                              |

Phase 5 also adds `sales.customer_id` (composite foreign key to the shop's customers), `sales.credit_override_by_user_id` and `credit_override_reason`, and `sale_payments.reference` (card and wallet only).

How the rules are enforced (implemented in Phase 5):

- **The ledger drives the balance**, exactly like stock movements drive stock levels. A `BEFORE INSERT` trigger (`apply_ledger_entry`, `SECURITY DEFINER`, still under forced RLS) locks the customer's balance row, applies the amount and records `balance_after_poisha`. `app_user` cannot write `customer_balances` or change or delete ledger entries, so the balance always equals the sum of the ledger.
- **No overpayment:** the trigger refuses a `payment` that would make the balance negative (`overpayment`), unless `allows_credit` is set. Only confirmed online payments set it (the money has already been received), and a deferred check refuses it on any other method. A `sale_void` may leave store credit, because it reverses a charge that may already have been paid.
- **Sales and their dues:** `due_poisha > 0` needs a `customer_id` (CHECK). The deferred `check_sale_consistency` now checks that `paid_poisha` is the sum of the non-due payments, `due_poisha` the sum of the `due` payments, that the due is charged to the sale's customer exactly once (`sale_due` = `due_poisha`), and that it is reversed exactly once if, and only if, the sale is voided (`sale_void` = −`due_poisha`). It runs again when a sale is updated (voided) and whenever a ledger entry names a sale.
- **Due payments:** each must have exactly one ledger entry for the same customer and the negated amount (deferred check). An `online` payment must come from a `succeeded` intent of the same customer and amount (`due_payments_online_has_intent`, plus the deferred check).
- **Payment intents** may only change `status`, `val_id` and `completed_at` (column-level `GRANT UPDATE`), and a `succeeded` intent can never change again (trigger).
- **Callback lookup:** provider callbacks carry only our `tran_id` and no tenant. A read-only policy (`payment_intents_callback_lookup`) lets the API see the one intent whose `tran_id` equals the transaction-local `app.payment_tran_id`, and nothing else. Every write after that runs in the intent's own tenant context. Callbacks for unknown transactions are only logged by the application, never stored.

How the application uses them:

- **Split payments:** a sale is paid by one method (`payment`) or split across cash, card, mobile wallet and due (`payments`, each method at most once; the amounts must add up to the total exactly). Card and wallet payments are recorded manually with an optional reference; nothing is processed. Cash may be tendered above its part, and the difference is the change.
- **Credit limits:** the sale locks the customer row (after the products), so concurrent dues for one customer are checked one after another. A due beyond the limit is refused (409 `CREDIT_LIMIT_EXCEEDED`) unless the request carries `creditOverride.reason` and the caller has `sale:credit-override` (owners and managers); the override is stored on the sale with who approved it. Only owners and managers may set a limit.
- **Collecting a due** requires an `Idempotency-Key` (scope `due-payment`), locks the customer row and refuses more than the balance (409 `OVERPAYMENT`).
- **Voiding a sale** with a due writes one `sale_void` ledger entry reversing it, under the sale's row lock.
- **Online payments:** see [Online payments](#online-payments).

#### Online payments

1. Staff create a payment link for up to the customer's current balance (at least ৳10.00). The API calls the provider _outside_ any transaction (a slow gateway never holds locks), then stores the intent with its random `tran_id`.
2. The payer pays on the provider's page. The provider sends an IPN (server to server) and posts the payer's browser to our return URL.
3. Neither is trusted. For an IPN or a success return, the API asks the provider's **validation API** about the `val_id`, and records the payment only if the provider says it is valid and the transaction id, amount (exact, in poisha) and currency (`BDT`) all match the intent. Failure and cancel returns are only logged: they cannot be verified, and the payer may still pay with the same link.
4. Confirming locks the intent row `FOR UPDATE`. If it already succeeded, the callback is logged as `already_confirmed`. Otherwise one transaction marks it succeeded, inserts the `online` due payment and its ledger entry, and logs the callback. Together with the unique intent on `due_payments`, duplicate and concurrent callbacks record the payment exactly once.

Providers implement `PaymentProvider` (`createSession`, `validate`):

- **Mock** (default; refused when `NODE_ENV=production`): keeps its state in Redis, hosts a test payment page at `/pay/mock/<tran_id>` on the web app, and answers validation like SSLCommerz (`VALID` the first time, then valid again).
- **SSLCommerz sandbox**: session API `https://sandbox.sslcommerz.com/gwprocess/v4/api.php` (form POST), validation API `https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php`. The hosts are fixed in code, so it can never reach the live gateway. The IPN's `verify_sign` is not checked (its algorithm is not documented); the validation API is the source of truth.

### Phase 6: background jobs

Jobs live in Redis (BullMQ) and carry only ids. What they produce, and whether it was done, lives in Postgres:

| Table              | Key columns                                                                                                                                                                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `documents`        | a generated file: `sale_id`, `format` enum(`a4`,`receipt`), `variant` (the sale status it shows), `status` enum(`pending`,`ready`,`failed`), `generation`, `storage_key`, `size_bytes`. Unique `(tenant_id, sale_id, format, variant)`                                                       |
| `daily_reports`    | `report_date` (a calendar day in the shop's time zone), `status`, `summary jsonb` (`dailyReportSummarySchema`, integer poisha), `request_no`, `scheduled_at` (the schedule has produced it), `generated_at`. Unique `(tenant_id, report_date)`                                               |
| `report_settings`  | PK `tenant_id`; `report_time_minutes` (after midnight in the shop's time zone, default 480 = 08:00), `daily_report_email`, `low_stock_email`. No row means the defaults                                                                                                                      |
| `email_deliveries` | the email outbox: `user_id`, `kind`, `dedupe_key` unique per tenant, `payload jsonb`, `status` enum(`pending`,`sending`,`sent`,`failed`,`uncertain`,`skipped`), `attempts`, `error`, `sent_at`                                                                                               |
| `failed_jobs`      | one row per job that failed, updated on each failed attempt: `queue`, `job_id` (unique together), `name`, `data` (ids only), `error`, `attempts`, `exhausted`, `resolved_at`. `tenant_id` is null for jobs that belong to no shop; the policy shows those only when no tenant context is set |
| `demo_snapshots`   | PK `tenant_id`; `taken_at`, `data jsonb` (the demo shop's seeded rows), `last_reset_at`. Written only by the demo seed as the schema owner; `app_user` may read it and update `last_reset_at`                                                                                                |

How the rules are enforced (implemented in Phase 6):

- **Tenant context in jobs.** The worker connects as `app_user` and refuses a role that can bypass RLS. Its database client is private to `WorkerDb`; handlers can only query through `forShop(tenantId, ...)`, so a job that names another shop's row finds nothing.
- **Report days.** A report covers one calendar day, `[midnight, next midnight)` in `tenants.timezone`. A day's report is due at the shop's report time on the next day, so it is always complete. It counts sales made that day that are not voided when it is calculated; running it again after a void updates it.
- **Running twice is safe.** Job ids are fixed by what the job does. Beyond that, `scheduled_at`, the unique dedupe key and the fixed storage key mean a repeated job does not report, email or store anything a second time.
- **At most one email.** A delivery is claimed (`sending`, committed) before the mail server is contacted. If the outcome is lost, it becomes `uncertain` and is never sent again.
- **Demo reset.** `app_clear_demo_shop()` (`SECURITY DEFINER`) is the only way for `app_user` to delete business rows. The shop comes from the RLS context, its owner must have `users.is_demo`, and forced RLS still applies inside the function. The worker then inserts the snapshot again in the same transaction, so the stock, ledger and sale triggers re-check all of it. Users, memberships and sessions are not touched.

### Phase 7: dashboard, cache, rate limiting and audit logs

| Table        | Key columns                                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `audit_logs` | append-only: `actor_user_id`, `action` (e.g. `product.price_changed`), `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `ip`, `request_id`, `created_at` |

## Design decisions

Decided on 2026-11-04, before Phase 2.

| #   | Topic                  | Decision                                                                                                                                                                                                                                                                                                                                 |
| --- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Users in several shops | Yes, through `memberships`, with a role per shop.                                                                                                                                                                                                                                                                                        |
| 2   | Sign-in identifiers    | Owners and managers sign in with email and password. Cashiers sign in with phone and password. Phones are normalized to E.164 (`+8801XXXXXXXXX`) and are globally unique when present. No OTP for now.                                                                                                                                   |
| 3   | Staff accounts         | Owners create staff accounts directly with a temporary password. Staff must change it at first login. Owners can reset staff passwords. No invite links for now.                                                                                                                                                                         |
| 4   | Token storage          | Access token in browser memory. Refresh token in an httpOnly cookie, with flags set per environment. The refresh, logout and switch-tenant endpoints are protected against CSRF.                                                                                                                                                         |
| 5   | Branches               | Supported in the data model. One default branch is created per business and hidden in the UI. Stock transfers and branch management screens are out of scope for the MVP.                                                                                                                                                                |
| 6   | Quantities and prices  | Integer quantities in `piece`, `gram` or `ml`. A product's unit is locked once it has stock movements. Sale lines snapshot the unit price and line total in poisha. Rounding follows the [pricing and rounding rule](#pricing-and-rounding-rule).                                                                                        |
| 7   | Tax                    | Optional VAT rate per product (`vat_rate_bp`). **Shop prices include VAT**; sale lines store the VAT extracted from the line total with the documented rounding rule, plus a snapshot of the rate. The Mushak format is not implemented, and invoices are not presented as Mushak-compliant. (VAT-inclusive pricing decided 2026-11-13.) |
| 8   | Offline POS            | Not supported. The POS is online only.                                                                                                                                                                                                                                                                                                   |
| 9   | Payments               | A mock provider first, then the SSLCommerz sandbox (implemented in Phase 5 from the official docs). Callbacks are confirmed through the provider's validation API.                                                                                                                                                                       |
| 10  | Language               | English first. A translation layer exists from Phase 2, so UI text is not hard-coded. Bangla is added later if time allows.                                                                                                                                                                                                              |
| 11  | Deployment             | Decided in Phase 8.                                                                                                                                                                                                                                                                                                                      |

### Rules that follow from these decisions

These are implemented in Phase 2.

- **Staff identifiers by role:** a manager account needs an email; a cashier account needs a phone. Login accepts either identifier: if it contains `@` it is looked up as an email, otherwise as a normalized phone.
- **Existing people cannot be added as staff:** creating staff with an email or phone that already belongs to a user fails with 409. Adding an existing person to another shop needs their consent, which needs invite links (out of scope). A user can still belong to several shops by creating another business from their own account.
- **Who can reset a password:** an owner can reset a staff password only while the account is managed by that owner's shop (`managed_by_tenant_id`), and never an owner's. A managed account can only join another shop by starting its own business, which clears `managed_by_tenant_id` in the same transaction. So "managed by this shop" also means "belongs to no other shop", and the reset is one conditional update in the shop's own context, with no look at other shops. Otherwise, the owner of one shop could take over an account that owns or works at another shop.
- **What a reset or change does:** in one transaction it updates the password (a reset also sets `must_change_password`) and revokes all of that user's sessions and refresh tokens, which invalidates their access tokens immediately.
- **First-login gate:** while `must_change_password` is true, every API endpoint except `GET /auth/me`, `POST /auth/change-password` and `POST /auth/logout` returns 403 with code `PASSWORD_CHANGE_REQUIRED`.

### Still open

Nothing at the moment.
