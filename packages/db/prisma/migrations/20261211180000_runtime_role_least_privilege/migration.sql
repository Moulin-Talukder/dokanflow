-- Global tables have no Row Level Security, so the runtime role gets only the writes the
-- application makes. (Deferred finding 9, first part.)

-- Shops are created at registration and never changed or deleted by the running apps.
REVOKE UPDATE, DELETE ON "tenants" FROM app_user;

-- Accounts are never deleted, and only these columns change. In particular app_user can
-- no longer change who an account belongs to (email, phone) or turn the demo flag on or off.
REVOKE UPDATE, DELETE ON "users" FROM app_user;
GRANT UPDATE (
  "password_hash",
  "must_change_password",
  "password_changed_at",
  "last_tenant_id",
  "managed_by_tenant_id",
  "updated_at"
) ON "users" TO app_user;
