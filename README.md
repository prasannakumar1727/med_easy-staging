# Med Easy (pre-launch codebase)

Multi-pharmacy medicine marketplace for Tamil Nadu: customers, verified pharmacies, pharmacists, delivery partners and admins.
**Not approved for live medicine sales.** See `REMAINING_WORK.md` and `docs/compliance/REGULATORY_DECISIONS.md`.

## Architecture (modular monolith)

- `apps/api` NestJS 11 REST API (`/api/v1`, Swagger at `/api/docs` outside production). PostgreSQL via `pg` + SQL migrations (`apps/api/db/migrations`). Redis + BullMQ for the hourly refill tick.
- `apps/web` Next.js 15 (App Router), Tailwind 3, React Hook Form + Zod. Proxies `/api/v1/*` to the API so the HttpOnly cookie works same-origin.
- `packages/shared` pure domain rules (RBAC matrix, order state machine, FEFO allocation, refill maths, money) used by API and tests.
- Data layer note: **Prisma was not used.** Its engine download was blocked in the build sandbox, so repositories use `pg` with hand-written SQL migrations. Money is integer paise (`bigint`).

## Prerequisites (Windows 10/11)

Docker Desktop, or: Node 22, pnpm 10 (`corepack enable`), PostgreSQL 16, Redis 7.

## Quick start with Docker (PowerShell)

```powershell
Expand-Archive MedEasy_Complete_Project.zip -DestinationPath .; cd med-easy
docker compose up -d --build postgres redis api web
docker compose --profile tools run --rm migrate    # applies migrations and the legacy minimal dev fixture to medeasy
```

Web http://localhost:3000 · API http://localhost:4000/api/v1 · Swagger http://localhost:4000/api/docs
(Docker files were written but **could not be built in the authoring sandbox**; see the report.)

## Windows database-first demo setup

The demo seed must use an isolated local database named `medeasy_demo`. Start only PostgreSQL and Redis for seed verification; do not run the Compose `migrate` profile, which invokes the legacy seed against `medeasy`.

### Docker Desktop

In an elevated PowerShell, install Docker Desktop if it is not already installed:

```powershell
winget install --id Docker.DockerDesktop --exact --accept-source-agreements --accept-package-agreements
```

Restart Windows if the installer requests it, launch Docker Desktop, and enable its WSL 2 engine. From the repository root, start and verify only the existing infrastructure containers:

```powershell
docker compose up -d postgres redis
docker compose ps
docker compose exec -T postgres pg_isready -U medeasy -d medeasy
docker compose exec -T redis redis-cli ping
Test-NetConnection localhost -Port 5432
Test-NetConnection localhost -Port 6379
docker compose exec -T postgres createdb -U medeasy medeasy_demo
```

`pg_isready` must report accepting connections, Redis must print `PONG`, and both Windows port checks must succeed. If `medeasy_demo` already exists, do not drop it; inspect it and continue only if it is confirmed to be the isolated demo database.

Run this from the repository root. The migration runner applies SQL files in filename order (001, 002, 003, then the demo registry migration 004). It targets `medeasy_demo` for this explicit migration step; remove `DATABASE_URL` before invoking guarded demo commands because the demo URL itself is provided separately.

```powershell
$env:NODE_ENV = 'development'
$env:DATABASE_URL = 'postgresql://medeasy:medeasy_dev@localhost:5432/medeasy_demo'
corepack pnpm --filter @med-easy/api db:migrate
Remove-Item Env:DATABASE_URL
$env:DEMO_DATABASE_URL = 'postgresql://medeasy:medeasy_dev@localhost:5432/medeasy_demo'
$env:WHATSAPP_PROVIDER = 'none'
$env:RX_MEDICINE_SALES_ENABLED = 'false'
corepack pnpm --filter @med-easy/api db:demo:seed
corepack pnpm --filter @med-easy/api db:demo:seed
corepack pnpm --filter @med-easy/api db:demo:validate
```

The second seed invocation is the idempotency check. Validation must complete before reset. Reset is destructive only to registry-tagged demo rows and generated demo PDFs; run it only after confirming `DEMO_DATABASE_URL` names the local `medeasy_demo` database:

```powershell
corepack pnpm --filter @med-easy/api db:demo:reset
docker compose exec -T postgres psql -U medeasy -d medeasy_demo -Atc "SELECT count(*) FROM demo_record_registry WHERE dataset='medeasy-demo-v1';"
```

The final query must print `0`. The reset command does not drop the database, schema, migrations, or shared role/permission rows.

### Existing WSL 2 Ubuntu alternative

If Docker Desktop cannot be used, open the already-installed Ubuntu distribution with `wsl -d Ubuntu` and run the following inside its shell. These install/start commands have not been executed in this workspace:

```bash
sudo apt update
sudo apt install -y postgresql postgresql-contrib redis-server
sudo service postgresql start
sudo service redis-server start
sudo -u postgres psql -c "CREATE ROLE medeasy LOGIN PASSWORD 'medeasy_dev';"
sudo -u postgres psql -c "CREATE DATABASE medeasy_demo OWNER medeasy;"
pg_isready -h localhost -p 5432 -U medeasy -d medeasy_demo
redis-cli -h localhost -p 6379 ping
```

Back in Windows PowerShell, verify WSL localhost forwarding with the two `Test-NetConnection` commands above. Then use the same migration/seed/validation commands. If the role or database already exists, inspect it rather than deleting or recreating it. This WSL procedure is documented as a setup option, not as a verified connection.

## Without Docker

```powershell
corepack enable; pnpm install
copy .env.example .env     # fill SESSION_SECRET, ACTION_TOKEN_SECRET, PAYMENT_WEBHOOK_SECRET (>=32/32/16 random chars)
pnpm --filter @med-easy/shared build
$env:DATABASE_URL="postgresql://medeasy:medeasy_dev@localhost:5432/medeasy"
pnpm --filter @med-easy/api db:migrate; pnpm --filter @med-easy/api db:seed
pnpm --filter @med-easy/api build; pnpm --filter @med-easy/api start      # API
pnpm --filter @med-easy/web dev                                           # web (set API_URL if not :4000)
```

The API reads real environment variables (it does not load `.env` itself); export them in your shell or use your process manager.

## Tests

`pnpm --filter @med-easy/api test` needs PostgreSQL with a database `medeasy_test` (user `medeasy`) and Redis at `REDIS_URL`. Browser flow: `node tests/e2e/customer-flow.mjs` with API+web running and seeded (requires `playwright`).

## Pharmacy listings and inventory

Pharmacy owners and managers can add/update medicine prices under **Listings & pricing**. Only verified pharmacies can activate a listing. The **Inventory** screen supports receiving a batch and recalling existing batches; all listing and batch operations are scoped to active pharmacy memberships on the API. Prescription review remains a separate pharmacist workflow.

## Isolated synthetic demo dataset

The demo seeder populates PostgreSQL with fictional, clearly labelled records used by the existing authenticated screens. It creates 4 demo pharmacies (3 simulated active, 1 pending review), 10 customers, 4 owners, 4 pharmacists, 4 inventory staff, 3 delivery partners, a demo admin, 50 synthetic catalogue entries, stock batches, 20 sample orders, 6 synthetic prescription PDFs, 5 refill plans, and customer cart lines. All created rows are tagged in `demo_record_registry`; the PDF samples are private local files and explicitly state they are not prescriptions.

**Use a separate local database whose name ends in `_demo`.** The seeder requires `DEMO_DATABASE_URL`, refuses production/staging, rejects the application `DATABASE_URL` target and any untagged business data in the target database, runs forward migrations, and never drops a schema. Do not point it at a pilot, shared, or production database. If you already ran the Docker quick-start fixture, create a separate empty `medeasy_demo` database; do not seed into `medeasy`.

PowerShell, from the repository root:

```powershell
createdb -U medeasy medeasy_demo
$env:NODE_ENV = 'development'
$env:DEMO_DATABASE_URL = 'postgresql://medeasy:medeasy_dev@localhost:5432/medeasy_demo'
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
$env:WHATSAPP_PROVIDER = 'none'
$env:RX_MEDICINE_SALES_ENABLED = 'false'
corepack pnpm --filter @med-easy/api db:demo:seed
corepack pnpm --filter @med-easy/api db:demo:validate
```

To run the application against the demo database, set `$env:DATABASE_URL = $env:DEMO_DATABASE_URL` in the API process environment after seeding. Keep `WHATSAPP_PROVIDER=none` and `RX_MEDICINE_SALES_ENABLED=false`. The current payment adapter is mock-only; the demo seed does not create payment-provider records, charge cards, or send WhatsApp messages. Order payment statuses are synthetic display/workflow fixtures, not evidence of a real payment.

The demo-only password for all demo accounts is `DemoOnly-Reset-Me-2026!`. Accounts:

- Customers: `customer01` through `customer10` at `@demo.medeasy.test`.
- Pharmacy owners: `owner01` through `owner04` at `@demo.medeasy.test`.
- Pharmacists: `pharmacist01` through `pharmacist04` at `@demo.medeasy.test`.
- Inventory staff: `inventory01` through `inventory04` at `@demo.medeasy.test`.
- Delivery partners: `delivery01` through `delivery03` at `@demo.medeasy.test`.
- Platform admin: `admin@demo.medeasy.test` (requires MFA). Development-only TOTP secret (hex): `3132333435363738393031323334353637383930`. Generate a current code from the API package with:

```powershell
corepack pnpm --filter @med-easy/api exec tsx -e "import { totp } from './src/modules/auth/auth.service'; console.log(totp('3132333435363738393031323334353637383930'))"
```

These are shared throwaway credentials for local demos only. Do not expose the demo API publicly or reuse these credentials. The pharmacist credential values and pending pharmacy licence value are conspicuously synthetic placeholders; `verified` flags only simulate workflow access in the isolated database and do not assert real credentials or licences.

Safe reset removes only rows tagged for this demo dataset and its generated private PDFs; it leaves migrations, schema, and shared role/permission rows intact:

```powershell
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
corepack pnpm --filter @med-easy/api db:demo:reset
```

Re-run `db:demo:seed` after reset. Validation checks fixture counts/states, synthetic document hashes, low/expired stock, pending verification and prescription states, delivery/order states, due refill, and disabled WhatsApp settings. The legacy `db:seed` is a separate small test/development fixture and is not the reset mechanism for this isolated dataset.

## Integrations

- Payments: **mock** provider only (HMAC-signed webhook over the raw body); it is rejected in staging/production. A real Indian PSP needs a new `PaymentProvider` adapter + approved seller/settlement model.
- WhatsApp: `WHATSAPP_PROVIDER=none` (UI shows Not configured) or `mock` (dev; events flagged simulated). `cloud_api` is **not implemented** and is rejected at startup.
- Storage: local adapter (development/test only). No S3 adapter exists, and `STORAGE_PROVIDER=s3` is rejected. The EICAR scanner is a development/test stub, not production malware scanning; staging/production startup is rejected until a real scanner exists.

## Limitations of refill estimates

Estimates use user-entered pack size and daily use; they ignore missed doses, dose changes and stock stored elsewhere. They are reminders, never clinical advice.

## Troubleshooting

`Invalid configuration: ...` lists missing env keys. `ECONNREFUSED :5432` Postgres not running. Port 3000/4000 busy: stop the old process.
