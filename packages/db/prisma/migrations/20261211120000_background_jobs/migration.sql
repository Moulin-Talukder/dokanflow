-- Phase 6: background jobs. Generated documents, daily reports, report settings, the
-- email outbox, the failed-job log and the demo shop's snapshot.

-- CreateEnum
CREATE TYPE "job_result_status" AS ENUM ('pending', 'ready', 'failed');

-- CreateEnum
CREATE TYPE "document_format" AS ENUM ('a4', 'receipt');

-- CreateEnum
CREATE TYPE "email_delivery_status" AS ENUM ('pending', 'sending', 'sent', 'failed', 'uncertain', 'skipped');

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "format" "document_format" NOT NULL,
    "variant" "sale_status" NOT NULL,
    "status" "job_result_status" NOT NULL DEFAULT 'pending',
    "generation" INTEGER NOT NULL DEFAULT 1,
    "storage_key" TEXT,
    "size_bytes" INTEGER,
    "error" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ready_at" TIMESTAMPTZ(3),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "report_date" DATE NOT NULL,
    "status" "job_result_status" NOT NULL DEFAULT 'pending',
    "summary" JSONB,
    "error" TEXT,
    "request_no" INTEGER NOT NULL DEFAULT 0,
    "requested_at" TIMESTAMPTZ(3),
    "requested_by_user_id" UUID,
    "scheduled_at" TIMESTAMPTZ(3),
    "generated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_settings" (
    "tenant_id" UUID NOT NULL,
    "report_time_minutes" INTEGER NOT NULL DEFAULT 480,
    "daily_report_email" BOOLEAN NOT NULL DEFAULT true,
    "low_stock_email" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "email_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "email_delivery_status" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "email_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "failed_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID,
    "queue" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "error" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "max_attempts" INTEGER NOT NULL,
    "exhausted" BOOLEAN NOT NULL DEFAULT false,
    "first_failed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_failed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "failed_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_snapshots" (
    "tenant_id" UUID NOT NULL,
    "taken_at" TIMESTAMPTZ(3) NOT NULL,
    "data" JSONB NOT NULL,
    "last_reset_at" TIMESTAMPTZ(3),

    CONSTRAINT "demo_snapshots_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documents_tenant_id_sale_id_format_variant_key" ON "documents"("tenant_id", "sale_id", "format", "variant");

-- CreateIndex
CREATE UNIQUE INDEX "daily_reports_tenant_id_report_date_key" ON "daily_reports"("tenant_id", "report_date");

-- CreateIndex
CREATE INDEX "email_deliveries_tenant_id_status_idx" ON "email_deliveries"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "email_deliveries_tenant_id_dedupe_key_key" ON "email_deliveries"("tenant_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "failed_jobs_tenant_id_last_failed_at_idx" ON "failed_jobs"("tenant_id", "last_failed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "failed_jobs_queue_job_id_key" ON "failed_jobs"("queue", "job_id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_sale_id_fkey" FOREIGN KEY ("tenant_id", "sale_id") REFERENCES "sales"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_settings" ADD CONSTRAINT "report_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "failed_jobs" ADD CONSTRAINT "failed_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_snapshots" ADD CONSTRAINT "demo_snapshots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Rules the Prisma schema cannot express
-- ---------------------------------------------------------------------------

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_ready_has_file" CHECK (
    "status" <> 'ready' OR ("storage_key" IS NOT NULL AND "size_bytes" > 0 AND "ready_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "documents_generation_positive" CHECK ("generation" >= 1);

ALTER TABLE "daily_reports"
  ADD CONSTRAINT "daily_reports_ready_has_summary" CHECK (
    "status" <> 'ready' OR ("summary" IS NOT NULL AND "generated_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "daily_reports_request_no_non_negative" CHECK ("request_no" >= 0);

ALTER TABLE "report_settings"
  ADD CONSTRAINT "report_settings_time_of_day" CHECK ("report_time_minutes" BETWEEN 0 AND 1439);

ALTER TABLE "email_deliveries"
  ADD CONSTRAINT "email_deliveries_kind_known" CHECK ("kind" IN ('daily-report', 'low-stock')),
  ADD CONSTRAINT "email_deliveries_dedupe_key_present" CHECK (length("dedupe_key") BETWEEN 1 AND 200),
  ADD CONSTRAINT "email_deliveries_sent_has_time" CHECK ("status" <> 'sent' OR "sent_at" IS NOT NULL);

ALTER TABLE "failed_jobs"
  ADD CONSTRAINT "failed_jobs_attempts_positive" CHECK ("attempts" >= 1 AND "max_attempts" >= 1);

-- Row Level Security: tenant isolation on every new table.
ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "documents_tenant_isolation" ON "documents"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "daily_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "daily_reports" FORCE ROW LEVEL SECURITY;
CREATE POLICY "daily_reports_tenant_isolation" ON "daily_reports"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "report_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "report_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "report_settings_tenant_isolation" ON "report_settings"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "email_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "email_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "email_deliveries_tenant_isolation" ON "email_deliveries"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- Some jobs belong to no shop (the scheduler, the demo reset). Their rows hold no shop
-- data and are visible only when no tenant context is set; a shop sees only its own.
ALTER TABLE "failed_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "failed_jobs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "failed_jobs_tenant_isolation" ON "failed_jobs"
  USING ("tenant_id" IS NOT DISTINCT FROM app_current_tenant_id())
  WITH CHECK ("tenant_id" IS NOT DISTINCT FROM app_current_tenant_id());

ALTER TABLE "demo_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "demo_snapshots" FORCE ROW LEVEL SECURITY;
CREATE POLICY "demo_snapshots_tenant_isolation" ON "demo_snapshots"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- Privileges. Records of what jobs did are kept; only the demo seed (schema owner)
-- writes a snapshot, and the worker may only note when it was last restored.
REVOKE DELETE ON "documents" FROM app_user;
REVOKE DELETE ON "daily_reports" FROM app_user;
REVOKE DELETE ON "report_settings" FROM app_user;
REVOKE DELETE ON "email_deliveries" FROM app_user;
REVOKE DELETE ON "failed_jobs" FROM app_user;
REVOKE INSERT, UPDATE, DELETE ON "demo_snapshots" FROM app_user;
GRANT UPDATE ("last_reset_at") ON "demo_snapshots" TO app_user;

-- Deletes the business data of the current shop, if and only if it is a demo shop.
-- app_user cannot delete financial rows itself; this is the one exception, and it has
-- three guards: the shop comes from the RLS context (never an argument), the shop's
-- owner must be flagged users.is_demo, and FORCE ROW LEVEL SECURITY still applies to
-- the function's owner, so it cannot see another shop's rows even without the WHERE.
-- The shop, its branches, users, memberships and login sessions are kept, so people
-- using the demo stay signed in. The caller restores the snapshot in the same
-- transaction (packages/server, restoreDemoShop).
CREATE FUNCTION app_clear_demo_shop() RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  shop uuid := app_current_tenant_id();
BEGIN
  IF shop IS NULL OR NOT EXISTS (
    SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.tenant_id = shop AND m.role = 'owner' AND u.is_demo
  ) THEN
    RAISE EXCEPTION 'not_a_demo_shop' USING ERRCODE = 'P0001';
  END IF;

  -- Same lock order as a sale (products by id, then customers): sales in progress
  -- finish first, and new ones wait for the restored rows.
  PERFORM 1 FROM products WHERE tenant_id = shop ORDER BY id FOR UPDATE;
  PERFORM 1 FROM customers WHERE tenant_id = shop ORDER BY id FOR UPDATE;

  DELETE FROM documents WHERE tenant_id = shop;
  DELETE FROM daily_reports WHERE tenant_id = shop;
  DELETE FROM report_settings WHERE tenant_id = shop;
  DELETE FROM email_deliveries WHERE tenant_id = shop;
  DELETE FROM failed_jobs WHERE tenant_id = shop;
  DELETE FROM payment_callbacks WHERE tenant_id = shop;
  DELETE FROM customer_ledger_entries WHERE tenant_id = shop;
  DELETE FROM due_payments WHERE tenant_id = shop;
  DELETE FROM payment_intents WHERE tenant_id = shop;
  DELETE FROM sale_payments WHERE tenant_id = shop;
  DELETE FROM sale_items WHERE tenant_id = shop;
  DELETE FROM sales WHERE tenant_id = shop;
  DELETE FROM stock_movements WHERE tenant_id = shop;
  DELETE FROM stock_levels WHERE tenant_id = shop;
  DELETE FROM customer_balances WHERE tenant_id = shop;
  DELETE FROM customers WHERE tenant_id = shop;
  DELETE FROM products WHERE tenant_id = shop;
  DELETE FROM categories WHERE tenant_id = shop;
  DELETE FROM invoice_counters WHERE tenant_id = shop;
  DELETE FROM idempotency_keys WHERE tenant_id = shop;
END;
$$;
REVOKE ALL ON FUNCTION app_clear_demo_shop() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_clear_demo_shop() TO app_user;
