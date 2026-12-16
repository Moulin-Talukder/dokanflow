# DokanFlow

Point of sale, inventory and customer dues (_baki_) for small retail shops in Bangladesh. A multi-tenant SaaS built to production standards: PostgreSQL Row Level Security per shop, row-locked sales that cannot oversell, idempotent payments, and money stored as integer poisha.

**Live demo: [dokanflow.web-moulin.com](https://dokanflow.web-moulin.com)**. Choose **Try the demo**, or log in with `demo@example.com` / `dokanflow-demo`. The demo shop goes back to its first state every 6 hours, and online payments and email are off.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pos-dark.png">
  <img src="docs/screenshots/pos-light.png" alt="The DokanFlow point of sale with a cart, cash payment and change due">
</picture>

## Try it

Use the [live demo](https://dokanflow.web-moulin.com), or run it locally (below), open http://localhost:3000 and choose **Try the demo**, or log in with `demo@example.com` / `dokanflow-demo`. The demo shop is a Mirpur grocery with a month of sales, stock and customer dues. The demo account can do everything an owner can except change its password, manage staff or create shops.

## Features

- **Point of sale**: search, scan or tap; keyboard shortcuts (F2, F4, Ctrl+Enter); weighed goods by the kg; line and sale discounts; VAT-inclusive prices; cash change; split cash, card, bKash and due payments; A4 invoices and 80 mm receipts.
- **Inventory**: every change is a stock movement, so stock always reconciles; stock in, adjustments with reasons, low-stock alerts, units locked once stock moves.
- **Customer dues**: credit limits with a manager override, partial collections, a ledger that drives every balance, printable statements.
- **Online payments**: payment links through a mock gateway or the SSLCommerz sandbox, confirmed with the provider and recorded exactly once.
- **Reports and documents**: a daily report per shop, scheduled in its own time zone and emailed to the owner with a low-stock alert; invoice PDFs in A4 and 80 mm, Bangla included; retried, idempotent background jobs.
- **Multi-shop and roles**: one login for several shops; owners, managers and cashiers with permissions enforced by the API.

## Screenshots

Every screen comes in light and dark mode. GitHub shows the one that matches your theme.

|                                                                                                                                                                                                                   |                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/landing-dark.png"><img src="docs/screenshots/landing-light.png" alt="Landing page"></picture> Landing page                         | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/login-dark.png"><img src="docs/screenshots/login-light.png" alt="Login with the demo account"></picture> Login, with the demo account |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/products-dark.png"><img src="docs/screenshots/products-light.png" alt="Products"></picture> Products and stock status              | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/product-dark.png"><img src="docs/screenshots/product-light.png" alt="Product detail"></picture> Product detail, stock in and history  |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/sales-dark.png"><img src="docs/screenshots/sales-light.png" alt="Sales"></picture> Sales history                                   | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/invoice-a4-dark.png"><img src="docs/screenshots/invoice-a4-light.png" alt="A4 invoice"></picture> A4 invoice (80 mm receipt too)      |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/customer-dark.png"><img src="docs/screenshots/customer-light.png" alt="Customer ledger"></picture> Customer ledger and collections | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dues-dark.png"><img src="docs/screenshots/dues-light.png" alt="Dues"></picture> Dues                                                  |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/statement-dark.png"><img src="docs/screenshots/statement-light.png" alt="Statement"></picture> Printable statement                 | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/staff-dark.png"><img src="docs/screenshots/staff-light.png" alt="Staff"></picture> Staff and roles                                    |

All screenshots are in [docs/screenshots](docs/screenshots).

## Stack

- **Web**: Next.js 16, React 19, TypeScript, Tailwind CSS 4, shadcn/ui, TanStack Query, React Hook Form, Zod 4
- **API**: NestJS 12, Prisma 7, OpenAPI, Argon2, Redis rate limiting
- **Jobs**: BullMQ workers with a long-running and a cron mode, PDFKit, SMTP email (Mailpit in development)
- **Data**: PostgreSQL 18 with Row Level Security, Redis 8
- **Quality**: Vitest unit and integration tests against real Postgres and Redis, ESLint, Prettier, GitHub Actions

## Run it locally

```bash
cp .env.example .env
pnpm install
pnpm infra:up          # Postgres, Redis and Mailpit in Docker
pnpm db:deploy         # migrations
pnpm demo:seed         # the demo shop
pnpm dev               # web on :3000, API on :4000 (Swagger at /api/docs)
```

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for tests and everyday commands, [docs/SCHEMA.md](docs/SCHEMA.md) for the data model and its guarantees, and [docs/ROADMAP.md](docs/ROADMAP.md) for what comes next. [docs/DEPLOY_CPANEL.md](docs/DEPLOY_CPANEL.md) is a step-by-step guide to putting the demo online on shared cPanel hosting with Neon and Upstash.
