-- Demo accounts (public demo login).
--
-- A demo user can use the shop like any owner, but the API refuses the actions that
-- would lock other visitors out or let them take over accounts: changing the password,
-- managing staff (create, reset passwords) and creating more shops. The flag is set
-- only by the demo seed (`pnpm demo:seed`), never through the API.
ALTER TABLE "users" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;
