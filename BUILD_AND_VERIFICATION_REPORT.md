# Build and verification report

Produced in a Linux sandbox (Node 22, PostgreSQL 16, Redis 7, Chromium). Statuses: PASS / FAIL / NOT RUN / BLOCKED / MOCKED / PENDING APPROVAL.

## What exists

NestJS API (auth/sessions/CSRF/MFA-for-admins, RBAC, tenant isolation, catalogue, FEFO stock reservation, idempotent checkout, payments webhook, refunds, pharmacy orders/inventory, delivery, prescriptions with quarantine/scan boundary/review, WhatsApp provider abstraction with single-use action links, refill engine + BullMQ tick, audit/security events, admin verification), Next.js web app (21 routes across customer, pharmacy, pharmacist, delivery, admin), SQL migrations + seed, Docker/CI files, docs. See REMAINING_WORK.md for everything missing.

## Versions

Node 22.23, pnpm 10.28, TypeScript 5.9.3, NestJS 11.2.12, Next 15.5.29, React 19.1, Tailwind 3.4.19, zod 4.6.7, pg 8.16, BullMQ 5.81, argon2 (argon2id), Jest 29, PostgreSQL 16, Redis 7.

## Results

| Check                                         | Status           | Detail                                                                                                                                                                                 |
| --------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependency install                            | PASS             | `pnpm install`, lockfile committed                                                                                                                                                     |
| Prettier                                      | PASS             | `prettier --check .`                                                                                                                                                                   |
| ESLint api / web                              | PASS / PASS      | `--max-warnings 0`, no `any`                                                                                                                                                           |
| TypeScript strict api / web / shared          | PASS             | 0 errors                                                                                                                                                                               |
| API build / web build                         | PASS             | `tsc`; `next build` 18 routes                                                                                                                                                          |
| Unit tests                                    | PASS             | 11 (shared rules)                                                                                                                                                                      |
| Integration + security tests                  | PASS             | 39 against real PostgreSQL via Supertest (all 18 listed security scenarios incl. concurrent oversell, webhook forgery/replay, token expiry/replay, tenant isolation). Providers MOCKED |
| Browser E2E (Playwright lib script)           | PASS             | 9 steps: register, login, search, product, cart, checkout, sandbox payment, tracking, refills, authz, pharmacy views, logout. Providers MOCKED                                         |
| E2E not covered                               | NOT RUN          | pharmacist review, pharmacy accept and admin verification in browser (covered at API level only)                                                                                       |
| Migration validation                          | PASS             | applied to fresh DBs repeatedly (001, 002)                                                                                                                                             |
| Server boot + Swagger + BullMQ job registered | PASS             | compiled build against local PG/Redis                                                                                                                                                  |
| Dependency scan                               | PASS             | `pnpm audit --prod` moderate+: none (after zod 4 and postcss override)                                                                                                                 |
| Secret scan                                   | PASS (basic)     | regex grep only; gitleaks is in CI but NOT RUN                                                                                                                                         |
| Docker image build / compose up               | BLOCKED          | no Docker daemon in the sandbox; Dockerfiles and compose are UNTESTED                                                                                                                  |
| Trivy / container scan                        | NOT RUN          |                                                                                                                                                                                        |
| Load tests / benchmarks                       | NOT RUN          | no numbers are claimed                                                                                                                                                                 |
| Real WhatsApp, real payment provider, S3      | NOT RUN          | not implemented; WhatsApp and payments are MOCKED                                                                                                                                      |
| Regulatory approval                           | PENDING APPROVAL | see docs/compliance/REGULATORY_DECISIONS.md                                                                                                                                            |

## Defects found and fixed during the build

Repeated action on a terminal order returned 500 (now 409); oversized body returned 500 (now 413); upload limit of 100 kB would have rejected real prescriptions (route-specific 8 MB); route shadowing of `/delivery/assign`; stale payment status after starting payment in the UI; `tsx` cannot run Nest (no decorator metadata) so dev/start use compiled output.

## Known defects / limitations

Redis-backed rate limiting is now shared across API instances and requires Redis at startup. The Redis integration test remains unverified in this workspace because no Redis service is available. Production/staging startup is intentionally rejected: the only payment provider is mock, S3 storage and a production malware scanner are not implemented, and local storage is development/test-only. The EICAR scanner is a development/test stub, not malware protection. Production CSP uses per-request nonces without `unsafe-inline`; development permits `unsafe-eval` for the Next.js development bundler. `trust proxy` is set to 1 hop, so deployment must place the API behind exactly the configured trusted proxy topology; login throttling uses the forwarded client IP only under that trust assumption.

## Run locally

See README.md (Docker path is untested; the non-Docker path was exercised).

## Current workspace verification update (2026-12-11)

The following checks were run against the current Windows workspace after adding the pharmacy listing/pricing and batch-receiving screens:

| Check                                      | Result  | Detail                                                                                                                        |
| ------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Locked dependency install                  | PASS    | `corepack pnpm install --frozen-lockfile` completed with pnpm 10.28.0.                                                        |
| Shared package build                       | PASS    | `corepack pnpm --filter @med-easy/shared build`.                                                                              |
| API TypeScript / build                     | PASS    | `corepack pnpm --filter @med-easy/api typecheck` and `build`.                                                                 |
| API changed-file ESLint                    | PASS    | ESLint run directly for `controllers.ts` and `security.e2e-spec.ts`.                                                          |
| API package ESLint script                  | BLOCKED | Existing script passes `src test`; no `apps/api/test` directory exists.                                                       |
| Web ESLint / TypeScript / production build | PASS    | The final Next.js build includes `/pharmacy/listings`.                                                                        |
| Prettier changed-file check                | PASS    | All changed source files checked.                                                                                             |
| Shared unit tests                          | PASS    | 11 tests in `src/__tests__/shared.spec.ts`.                                                                                   |
| API integration/security suite             | BLOCKED | Attempted; test setup could not connect to `localhost:5432` to reset `medeasy_test`. The new DB-backed cases did not execute. |
| Docker Compose validation                  | NOT RUN | Docker CLI is unavailable in this workspace. Compose Rx sales default was inspected and set to false.                         |

## Latest UI/core implementation verification

The current checkpoint adds initial data-backed implementations of the six requested screens, forward-only server-cart persistence, and focused regression coverage. It does not complete all the broader workflows listed in `REMAINING_WORK.md`.

| Check                                        | Result            | Detail                                                                                                                                                                                                                                        |
| -------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web ESLint / TypeScript                      | PASS              | `corepack pnpm --filter @med-easy/web lint` and `typecheck`.                                                                                                                                                                                  |
| Web security tests                           | PASS              | 2 CSP tests.                                                                                                                                                                                                                                  |
| Next.js production build                     | PASS              | Built all 21 routes. Next.js warns that it inferred `C:\Users\Prasanna` as workspace root due to an unrelated lockfile there; build succeeds.                                                                                                 |
| API ESLint / TypeScript / build              | PASS              | API lint script now targets existing `src` tests (rather than nonexistent `test`); all three commands pass.                                                                                                                                   |
| Focused API unit tests                       | PASS              | `security-hardening`, `redis-throttler.storage`, and shared-domain suites: 19 tests passed.                                                                                                                                                   |
| Full API Jest suite / PostgreSQL integration | BLOCKED           | Full run stops during `resetDb()` because PostgreSQL at `localhost:5432` is unavailable. The new server-cart isolation and concurrency e2e test is present but did not execute.                                                               |
| Redis integration                            | BLOCKED           | Redis at `localhost:6379` is unavailable. Unit tests pass; live distributed behavior remains unverified.                                                                                                                                      |
| Migration 003                                | NOT RUN           | `003_customer_carts.sql` was added but could not be applied or validated against a live PostgreSQL server.                                                                                                                                    |
| Browser workflow / visual comparison         | PARTIAL / BLOCKED | Inspected the unauthenticated admin error state at 976×768 and 310×746. APIs were unavailable, so authenticated role navigation, real data, interactions, and screenshot comparison could not be verified. No production data was fabricated. |
| Docker Compose                               | NOT RUN           | Docker CLI is unavailable.                                                                                                                                                                                                                    |

All six role-specific screens now exist in the existing web app and call real authenticated APIs, but database-backed behavior remains unverified. Pharmacy location/hours/document records, support and admin-user flows, clarification conversations, delivery events/proofs, consent/deletion workflows, outbox notifications, pending-payment expiry, and refill-cycle restart remain incomplete. Real payment, WhatsApp, S3, and production malware scanning are not implemented; do not enable Rx sales or claim production readiness.

The first Next.js production build attempt hit ENOSPC; generated partial `.next` output was removed and the subsequent build passed. No database migration was needed because `pharmacy_listings` and the inventory tables already existed. Existing tests explicitly set Rx sales true to exercise gated test flows; application defaults and Docker Compose remain false.

## Security hardening verification update

| Check                                                 | Result            | Detail                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fail-closed application defaults                      | PASS              | `RX_MEDICINE_SALES_ENABLED` defaults to false in application configuration and Docker Compose. Mock payment, local storage, S3, mock WhatsApp, and development login cannot be used as production/staging integrations; unsupported providers are rejected rather than represented as available. |
| API security/config regression tests                  | PASS / SKIPPED    | `security-hardening.spec.ts` and `redis-throttler.storage.spec.ts`: 8 tests passed; the opt-in Redis integration test was skipped because `REDIS_URL` is unset.                                                                                                                                  |
| API type-check / build / lint                         | PASS              | API `typecheck`, `build`, and ESLint over `src` completed successfully.                                                                                                                                                                                                                          |
| Redis-backed distributed throttling                   | PARTIAL / BLOCKED | Atomic Redis Lua storage is covered by unit tests. Live multi-instance validation requires `REDIS_URL`; the final test run skipped it because that variable is unset, and an earlier localhost attempt failed with `MaxRetriesPerRequestError`. No Redis service is available in this workspace. |
| Production CSP nonce tests                            | PASS              | Web security tests: 2 passed. Production policy uses a per-request nonce and does not permit inline scripts/styles.                                                                                                                                                                              |
| CSP live-server validation                            | PASS              | Built Next.js server response contained CSP; all 14 script tags carried the nonce, and separate requests rotated the nonce. The nonce strategy required dynamic rendering through the root layout.                                                                                               |
| Web type-check / lint / build                         | PASS              | All completed successfully. Next.js emitted a workspace-root inference warning because of an additional lockfile under the user profile; it did not prevent the build.                                                                                                                           |
| Real payment, S3 storage, production malware scanning | NOT IMPLEMENTED   | These providers are explicitly unavailable and production/staging configuration fails closed. No credentials or working integrations are claimed.                                                                                                                                                |

## Synthetic demo seed verification update

The demo seed is an isolated, deterministic path separate from the legacy `db:seed`. It tags inserted business rows in a demo registry, refuses non-local or non-`_demo` targets and untagged existing business data, uses a transaction and advisory lock, and offers scoped validation/reset commands. Fixtures include 4 demo pharmacies, 10 customers, staff and delivery accounts, 50 fictional catalogue entries, 400 inventory batches, 20 orders, 6 synthetic private PDFs, 5 refill plans, and customer cart lines. Demo payment states are fixtures only; no provider payments are created, and demo orders/plans cannot trigger payment or WhatsApp processing.

| Check                                             | Result                             | Detail                                                                                                                                                                                                            |
| ------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Demo fixture/environment unit tests               | PASS                               | `demo-seed.spec.ts`, shared-domain, security-hardening, and Redis storage suites: 23 tests passed.                                                                                                                |
| API ESLint / TypeScript / build                   | PASS                               | API lint, `typecheck`, and production TypeScript build completed successfully after fixing the demo URL guard and payment-helper nullability.                                                                     |
| Web checks                                        | PASS (prior current-workspace run) | Web typecheck, lint, CSP tests, and optimized Next.js build passed in the preceding UI checkpoint; no web source changed for the demo seed fixes.                                                                 |
| Migration 004 and live seed / idempotency / reset | BLOCKED                            | PostgreSQL is not listening on `localhost:5432`. Migration application, database writes, dataset count/hash validation, repeat-seed idempotency, and reset behavior have not been verified against a live server. |
| Live Redis integration                            | BLOCKED                            | Redis is not listening on `localhost:6379`; distributed runtime behavior remains unverified.                                                                                                                      |
| Demo credentials and provider effects             | DOCUMENTED / DISABLED              | Development-only credentials are documented in README. Real payment and WhatsApp sending are not configured; no real integration is claimed.                                                                      |

The initial focused run exposed and fixed two issues: a nullable query result in the payment demo-order guard and an environment guard that obscured its specific remote-host rejection. PostgreSQL-backed verification is the next required step; do not describe the seed as database-validated until that run succeeds.

## Database-first demo readiness check (2026-12-11)

### Local infrastructure inspection

| Check                            | Result                  | Detail                                                                                                                                                                                                                                                     |
| -------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker / Compose CLI             | UNAVAILABLE             | `Get-Command docker` returned no executable. Docker Desktop process/service was not found. `docker compose config` and `docker compose up` were not run.                                                                                                   |
| PostgreSQL / Redis Windows tools | UNAVAILABLE             | No `psql`, `pg_isready`, `createdb`, `redis-cli`, or `redis-server` executable/service was found.                                                                                                                                                          |
| WSL                              | AVAILABLE, STOPPED      | `wsl --list --verbose` reports Ubuntu, WSL 2, Stopped. No WSL service installation/start was performed.                                                                                                                                                    |
| PostgreSQL connectivity          | BLOCKED                 | `Test-NetConnection localhost -Port 5432 -InformationLevel Quiet` returned `False`.                                                                                                                                                                        |
| Redis connectivity               | BLOCKED                 | `Test-NetConnection localhost -Port 6379 -InformationLevel Quiet` returned `False`.                                                                                                                                                                        |
| Compose configuration inspection | INSPECTED, NOT EXECUTED | Existing Compose defines PostgreSQL 16 and Redis 7. Rx sales is `false`; its API service uses a mock WhatsApp provider, so the documented database-first procedure starts only `postgres redis` and does not start the API/web or invoke provider actions. |

### Database, seed, and account results

| Requested verification                              | Result  | Detail                                                                                                                                                                                                                                                  |
| --------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migrations 001–003 (and registry migration 004)     | NOT RUN | No reachable PostgreSQL. The migration runner applies `.sql` files lexically; no migration has been applied in this workspace session.                                                                                                                  |
| Demo seed and actual record counts                  | NOT RUN | No database connection; no demo database was created or populated here. Fixture counts in source are not actual database counts.                                                                                                                        |
| Repeat-seed/idempotency                             | NOT RUN | Requires a successful initial PostgreSQL seed.                                                                                                                                                                                                          |
| Database validation/document checksums              | NOT RUN | Requires the seeded PostgreSQL data and generated private files.                                                                                                                                                                                        |
| Reset/cleanup                                       | NOT RUN | Intentionally not attempted because no confirmed local demo database exists. No database or business rows were deleted.                                                                                                                                 |
| Production/pilot/remote/untagged-target protections | PARTIAL | Unit tests cover production mode, a non-demo database name, an application-DB match, and remote/Docker-service host rejection. The code includes a preflight query rejecting any untagged business rows; that SQL was not exercised without PostgreSQL. |
| Demo account role logins                            | NOT RUN | The fixtures define active account rows and role assignments; admin requires MFA. Actual login/session/role access cannot be established without a migrated, seeded database and running API/Redis.                                                     |
| Password output                                     | PASS    | Removed password output from both demo and legacy seed command logs. A source search found no seed logger printing the shared development passwords.                                                                                                    |

### Commands run in this Windows workspace

```powershell
Get-Command docker,podman,psql,pg_isready,createdb,redis-cli,redis-server,winget,wsl,choco -ErrorAction SilentlyContinue | Select-Object Name,Source
Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'postgres|redis|docker' -or $_.DisplayName -match 'PostgreSQL|Redis|Docker' } | Select-Object Name,DisplayName,Status
wsl.exe --list --verbose
Test-NetConnection -ComputerName localhost -Port 5432 -InformationLevel Quiet
Test-NetConnection -ComputerName localhost -Port 6379 -InformationLevel Quiet
Set-Location 'C:\Users\Prasanna\Downloads\MedEasy_Complete_Project\med-easy'
corepack pnpm --filter @med-easy/api lint
corepack pnpm --filter @med-easy/api typecheck
corepack pnpm --filter @med-easy/api build
Set-Location 'C:\Users\Prasanna\Downloads\MedEasy_Complete_Project\med-easy\apps\api'
corepack pnpm exec jest --runInBand src/__tests__/demo-seed.spec.ts src/__tests__/security-hardening.spec.ts src/__tests__/redis-throttler.storage.spec.ts src/__tests__/shared.spec.ts
```

The four focused Jest suites passed (23 tests); API lint, typecheck, and build passed. No migration, seed, validation, reset, Redis integration, or login command was run. Exact Docker Desktop and WSL 2 setup plus the guarded demo run sequence are documented in README.md; those setup commands remain instructions and were not executed.

## Database initialization and full verification (2026-12-12)

This section supersedes the 2026-12-11 database-blocked status above. Verification used the existing local Docker Desktop context `desktop-linux`. Only PostgreSQL and Redis Compose services were started; no legacy migration/seed profile, payment, WhatsApp, web, or reset command was run.

### Infrastructure and database target

| Check                                | Result | Actual result                                                                                                                                                                                                                               |
| ------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker / Compose                     | PASS   | Docker 29.10.1 and Compose 5.8.1; context `desktop-linux`.                                                                                                                                                                                  |
| PostgreSQL container                 | PASS   | `med-easy-postgres-1`, `postgres:16-alpine`, healthy; `pg_isready -U medeasy -d medeasy_demo` accepted connections. PostgreSQL reports 16.16.                                                                                               |
| Redis container                      | PASS   | `med-easy-redis-1`, `redis:7-alpine`, healthy; `redis-cli ping` returned `PONG`.                                                                                                                                                            |
| Host ports                           | PASS   | `Test-NetConnection localhost -Port 5432` and `-Port 6379` both returned `True`.                                                                                                                                                            |
| Configured application DB connection | PASS   | Node `pg` connected over TCP with the Compose/.env.example credentials to `medeasy`, user `medeasy`, PostgreSQL port 5432. The database initially had 0 public tables. It was not migrated or written.                                      |
| Demo database safety                 | PASS   | `medeasy_demo` was absent from `pg_database` before setup. It was created locally, owned by `medeasy`, and used as the only migration/seed target. It is separate from application DB `medeasy`. No existing database was dropped or reset. |

### Migrations, seed, and database counts

| Check                     | Result         | Actual result                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migrations                | PASS           | Applied in order: `001_init.sql`, `002_constraints.sql`, `003_customer_carts.sql`, `004_demo_record_registry.sql`. A subsequent migration-runner invocation returned `applied: (none)`.                                                                                                                                           |
| Initial seed              | PASS after fix | `db:demo:seed` completed and ran built-in validation. The first attempt rolled back because internal SQL identifier validation rejected numeric characters in `line1`/`line2`; the guard now permits digits after the first character.                                                                                            |
| Repeat seed / idempotency | PASS after fix | A repeat initially hit the database's immutable `order_addresses` trigger because the seeder attempted an update. The seeder now uses `ON CONFLICT DO NOTHING` for these immutable snapshots. A later repeat completed, and per-entity registry counts before/after were identical. Database immutability triggers were retained. |
| Final demo validation     | PASS           | `db:demo:validate` passed, including expected states, low/expired stock, disabled WhatsApp settings, and all 6 private PDF SHA-256 checks. `tagged=1354`.                                                                                                                                                                         |
| Reset                     | NOT RUN        | Not required for setup verification. No demo or non-demo rows/files were reset or deleted.                                                                                                                                                                                                                                        |

Actual demo registry counts after the successful repeat seed (all records are synthetic and registry-tagged):

| Entity type            | Count | Entity type            | Count |
| ---------------------- | ----: | ---------------------- | ----: |
| users                  |    26 | user_role_assignments  |    26 |
| pharmacies             |     4 | pharmacy_memberships   |    12 |
| pharmacy_licenses      |     1 | pharmacist_credentials |     4 |
| addresses              |    10 | user_consents          |     5 |
| medicine_categories    |     5 | medicines              |    50 |
| pharmacy_listings      |   200 | inventory_batches      |   400 |
| stock_movements        |   400 | customer_carts         |    10 |
| customer_cart_items    |     9 | prescriptions          |     6 |
| prescription_documents |     6 | prescription_reviews   |     4 |
| orders                 |    20 | order_addresses        |    20 |
| fulfilment_orders      |    20 | order_items            |    20 |
| order_status_events    |    70 | deliveries             |    10 |
| chronic_refill_plans   |     5 | chronic_refill_items   |     5 |
| refill_reminders       |     1 | refill_events          |     5 |

Validation also confirmed 3 simulated active pharmacies and 1 pending; prescriptions 2 pending, 1 rejected, 3 approved; 1 pending payment; orders 3 pending-payment, 3 accepted, 2 dispatched, 3 completed; 1 low-stock batch, 1 expired batch, and 1 due refill. Roles/permissions are shared lookup data and are not part of the demo registry: 9 roles and 27 permissions exist.

### Authenticated role and cart verification

The compiled API ran locally against `medeasy_demo` and Redis with development-only environment values, `WHATSAPP_PROVIDER=none`, and `RX_MEDICINE_SALES_ENABLED=false`. The API returned `system/demo-status.isDemo=true`; the customer cart API reported `rxSalesEnabled=false`.

| Account                              | Login and role assertion | Protected route result                                                                                                                                |
| ------------------------------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin@demo.medeasy.test` (MFA/TOTP) | PASS: `PLATFORM_ADMIN`   | `GET /admin/orders`: 200                                                                                                                              |
| `customer01@demo.medeasy.test`       | PASS: `CUSTOMER`         | `GET /cart`: 200                                                                                                                                      |
| `owner01@demo.medeasy.test`          | PASS: `PHARMACY_OWNER`   | `GET /pharmacy/dashboard`: 200                                                                                                                        |
| `inventory01@demo.medeasy.test`      | PASS: `INVENTORY_STAFF`  | `GET /pharmacy/inventory`: 200                                                                                                                        |
| `pharmacist01@demo.medeasy.test`     | PASS: `PHARMACIST`       | `GET /prescriptions/queue`: 200                                                                                                                       |
| `delivery01@demo.medeasy.test`       | PASS: `DELIVERY_PARTNER` | `GET /delivery/assigned`: 200                                                                                                                         |
| Negative authorization               | PASS                     | Customer `GET /admin/orders`: 403; delivery partner `GET /pharmacy/dashboard`: 403.                                                                   |
| Cart persistence                     | PASS                     | Customer 01's 2 seeded cart lines persisted across a fresh authenticated login.                                                                       |
| Pharmacy isolation                   | PASS                     | Adding an active Pharmacy 02 listing to that Pharmacy 01 cart returned HTTP 400 `SINGLE_PHARMACY_ONLY`; reread confirmed the cart remained unchanged. |

No payment rows or WhatsApp message events were created; all pharmacy WhatsApp flags and refill WhatsApp opt-ins remain false/zero. `RX_MEDICINE_SALES_ENABLED` remained false. The non-empty untagged-row guard is present and unit/environment tests passed, but that SQL refusal branch was not separately exercised against a second populated database.

### Commands and focused checks

```powershell
docker compose ps --all
docker compose exec -T postgres pg_isready -U medeasy -d medeasy_demo
docker compose exec -T redis redis-cli ping
Test-NetConnection -ComputerName localhost -Port 5432 -InformationLevel Quiet
Test-NetConnection -ComputerName localhost -Port 6379 -InformationLevel Quiet
docker compose exec -T postgres createdb -U medeasy -O medeasy medeasy_demo
$env:DATABASE_URL = 'postgresql://medeasy:medeasy_dev@localhost:5432/medeasy_demo'
corepack pnpm --filter @med-easy/api db:migrate
Remove-Item Env:DATABASE_URL
$env:DEMO_DATABASE_URL = 'postgresql://medeasy:medeasy_dev@localhost:5432/medeasy_demo'
corepack pnpm --filter @med-easy/api db:demo:seed
corepack pnpm --filter @med-easy/api db:demo:seed
corepack pnpm --filter @med-easy/api db:demo:validate
docker compose exec -T postgres psql -X -U medeasy -d medeasy_demo -v ON_ERROR_STOP=1 -At -F '=' -c "SELECT to_jsonb(r)->>'entityType',count(*) FROM demo_record_registry r WHERE dataset='medeasy-demo-v1' GROUP BY 1 ORDER BY 1;"
Set-Location 'C:\Users\Prasanna\Downloads\MedEasy_Complete_Project\med-easy\apps\api'
$env:DATABASE_URL = 'postgresql://medeasy:medeasy_dev@localhost:5432/medeasy'
corepack pnpm exec tsx -e "import {Pool} from 'pg'; (async()=>{const p=new Pool({connectionString:process.env.DATABASE_URL});try{const r=await p.query('SELECT current_database(),current_user,inet_server_addr(),inet_server_port(),version()');console.log(JSON.stringify(r.rows[0]))}finally{await p.end()}})()"
Remove-Item Env:DATABASE_URL
Set-Location 'C:\Users\Prasanna\Downloads\MedEasy_Complete_Project\med-easy'
corepack pnpm --filter @med-easy/api lint
corepack pnpm --filter @med-easy/api typecheck
corepack pnpm --filter @med-easy/api build
Set-Location 'C:\Users\Prasanna\Downloads\MedEasy_Complete_Project\med-easy\apps\api'
corepack pnpm exec jest --runInBand src/__tests__/demo-seed.spec.ts src/__tests__/security-hardening.spec.ts src/__tests__/redis-throttler.storage.spec.ts src/__tests__/shared.spec.ts
```

The role checks used `POST /api/v1/auth/login`, verified the returned role with `GET /api/v1/auth/me`, then called the protected GET routes in the table. The cart check compared customer01's `GET /api/v1/cart` contents before and after a fresh login; a CSRF-authenticated `PUT /api/v1/cart/items` with an active Pharmacy 02 listing returned the expected error and did not alter the stored lines.

Final focused results: API lint, typecheck, build PASS; four Jest suites PASS (23 tests); database migrations, seed, validation, live role and cart checks PASS. The full database e2e suite and its concurrency scenario were not run because its shared `resetDb()` helper drops the `public` schema of `medeasy_test`; no dedicated disposable e2e database was provisioned for this task. Docker API/web image builds, frontend browser workflows, live Redis distributed-throttle stress, and demo reset remain NOT VERIFIED / NOT RUN. Initial psql count/status queries using quoted camelCase fields were rejected by PowerShell native argument quoting; they were rerun using JSON field extraction and succeeded. No reset or legacy seed profile was used.

## Final demo workflow verification (2026-12-12)

This update verifies the existing demo database and current application workflow only. No migrations, seeding, reset, or database-destructive tests were run. `RX_MEDICINE_SALES_ENABLED=false`, the payment provider was mock-only, and WhatsApp remained `none`.

### Implemented and browser-verified workflow

| Area | Result | Evidence |
| --- | --- | --- |
| Customer checkout and order history | PASS | Customer01 created an order for DEMO catalogue items; order and lines persisted and appeared in a fresh order-history/detail fetch after delivery. |
| Simulated payment | PASS (DEMO ONLY) | The runtime-only demo simulation advanced the order through the existing signed event path. Customer status explicitly reads “simulated · paid · no money moved”; no payment provider or money was involved. |
| Pharmacy processing and delivery assignment | PASS | Owner01 accepted, prepared, marked ready, and assigned DEMO Delivery Partner 01 through the authorized pharmacy workflow. |
| Delivery pickup and completion | PASS | Delivery01 recorded pickup, then submitted a required demo proof note and completed delivery. Partner UI showed address/status only, not prescription or medicine data. |
| Persisted status visibility | PASS | Customer order detail and admin order monitoring showed `DELIVERED`; customer tracking listed pending payment → awaiting pharmacy → accepted → preparing → ready for dispatch → out for delivery → delivered. Pharmacy dashboard updated its delivered count/value. |
| Role-specific navigation | PASS | Browser login/logout switch was exercised for customer, pharmacy owner, pharmacist, delivery partner and platform admin (admin MFA). The shared role/sidebar now refreshes after auth changes without a full reload. |
| Pharmacist private document and extraction | PASS (SYNTHETIC ONLY) | Authorized pharmacist opened a private synthetic PDF and ran demo-only parsing. Output explicitly reported no medicine names or dosage information and no clinical interpretation. No approval/rejection was made. This is not OCR. |
| Internal WhatsApp review screen | PASS (NO SEND) | Pharmacy settings showed “Not configured”, a privacy-safe preview, and an awaiting order. The preview states it is not sent; no real WhatsApp message was sent. |
| Admin dashboard/order monitoring | PASS | Live database counts, pending pharmacy review, inventory/delivery metrics, audit activity and the delivered runtime order appeared. No hardcoded statistics were used in these views. |
| Pharmacy inventory screen | PASS (READ/VIEW) | Mobile browser rendered actual tagged inventory batches, MRP, expiry/stock states, search and management controls. No inventory mutation was performed in this check. |
| Mobile layout | PASS (SCOPED) | Chromium at 390×844 showed the mobile menu and inventory cards; admin order table is horizontally scrollable and now displays a mobile swipe hint. Desktop admin order monitoring was inspected at 1440×900. This is not a six-reference screenshot fidelity sign-off. |

Runtime order used for the demo journey: `8a9846af-3e92-462d-8933-f8bbed4d01d1` (demo customer, DEMO Pharmacy 01, non-prescription, simulated payment).

### Source changes and regression fixes

- Added a shared auth-change event so `useMe()` refreshes the shell identity/navigation immediately after login/logout.
- Restricted delivery partner assignment results to orders at `READY_FOR_DISPATCH` or `OUT_FOR_DELIVERY`, preventing a partner from seeing an address while pharmacy preparation is incomplete.
- Clarified pharmacist badge copy as “Demo workflow access” so synthetic fixture credentials are not presented as real verification.
- Added a mobile-only horizontal-scroll hint above the admin order table.
- Added the demo-only PDF text parser and focused tests, guarded simulated payment path, delivery assignment/proof requirement, and live admin delivery/inventory metrics in the prior implementation slice. Synthetic PDFs contain no actual medicine/dosage/patient content.

### Checks run in this continuation

| Check | Result | Detail |
| --- | --- | --- |
| API ESLint / TypeScript / build | PASS | `corepack pnpm --filter @med-easy/api lint`, `typecheck`, and `build`. |
| Focused PDF parser tests | PASS | `corepack pnpm --filter @med-easy/api exec jest --runInBand src/__tests__/demo-pdf-extractor.spec.ts`: 2 tests passed. |
| Web ESLint / TypeScript / production build | PASS | `corepack pnpm --filter @med-easy/web lint`, `typecheck`, and `build`; Next generated all 21 routes. A workspace-root inference warning remains because another lockfile exists under the user profile. |
| Web CSP regression tests | PASS | `corepack pnpm --filter @med-easy/web test`: 2 tests passed, including nonce-only production script/style policy. |
| Production web response/CSP | PASS | `GET http://localhost:3000/login` returned HTTP 200; response had a per-request nonce script policy and no `unsafe-inline` in `script-src`. |
| Browser end-to-end demo journey | PASS | Customer checkout → local simulation → pharmacy processing → partner assignment/pickup/completion → refreshed customer and admin state. |
| Mobile/desktop visual checks | PASS (SCOPED) | Captures inspected at 390×844 and 1440×900. Receipt: `C:\Users\Prasanna\.copilot\session-state\368c215e-8257-4494-b82f-2bdb4bdf5ae6\files\visual-evidence.json` (integrity validator PASS). Exact supplied references were not available for direct comparison. |

Captured files:

- `C:\Users\Prasanna\.copilot\session-state\368c215e-8257-4494-b82f-2bdb4bdf5ae6\files\medeasy-inventory-mobile.png`
- `C:\Users\Prasanna\.copilot\session-state\368c215e-8257-4494-b82f-2bdb4bdf5ae6\files\medeasy-admin-orders-mobile.png`
- `C:\Users\Prasanna\.copilot\session-state\368c215e-8257-4494-b82f-2bdb4bdf5ae6\files\medeasy-admin-orders-desktop.png`

### Remaining limitations / not verified

- Prescription approval/rejection/clarification was deliberately not performed on synthetic, explicitly non-clinical documents. The parser is a demo text parser, not OCR, not clinical extraction, and not approval.
- Real medicine sales remain disabled. The completed journey is non-prescription and uses a clearly labelled local payment simulation; this is not payment-provider integration.
- No real WhatsApp sending, S3 storage, production malware scanning, AWS, or production deployment was tested or claimed.
- Dedicated delivery event/proof tables, prescription clarification conversations, admin user/support management, pharmacy locations/hours/documents, and other items in `REMAINING_WORK.md` remain incomplete.
- No full database e2e suite, cross-pharmacy API re-run, concurrent inventory test, six-reference pixel comparison, or real-device test was run in this continuation.
- The production Next.js server and API were left running locally at `http://localhost:3000` and `http://localhost:4000`; both connect to the existing local `medeasy_demo` data. A development/prod build overlap briefly corrupted the dev cache during verification; stopping dev and starting the production build/server resolved it. Production HTTP/CSP and the authenticated order-monitoring route then responded successfully.
