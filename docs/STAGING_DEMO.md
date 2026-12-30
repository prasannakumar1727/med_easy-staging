# Seed synthetic demo data into staging

1. Deploy this code to the Railway API service and the Vercel frontend.
2. On your own computer run `node scripts/staging-demo-secrets.mjs`.
3. On the Railway API service (staging environment) set:
   - `NODE_ENV=staging` (check it; production is refused)
   - `FILE_UPLOADS_ENABLED=false` (unless a bucket and ClamAV are configured), `PAYMENT_PROVIDER=disabled`,
     `DEV_LOGIN_ENABLED=false`
   - `PORT=4000`
   - `ALLOW_STAGING_DEMO_SEED=isolated-synthetic-staging`
   - `STAGING_DEMO_PASSWORD` and `STAGING_DEMO_ADMIN_TOTP_SECRET` from step 2
4. Railway service, Settings, Deploy, Pre-deploy command:
   `pnpm --filter @med-easy/api db:demo:seed` (keep the existing `db:migrate` command)
5. Deploy. The log should say `Demo dataset seeded and validated`.
6. Remove the pre-deploy command and `ALLOW_STAGING_DEMO_SEED`, so later deploys do not reset demo data.

Accounts (all use `STAGING_DEMO_PASSWORD`), at `@demo.medeasy.test`:
`customer01`, `owner01`, `delivery01`, and `demo-admin` (see below). `owner01` covers inventory and
prescription review; staging refuses sign-in to the seeded `pharmacistNN` and `inventoryNN` accounts.

Notes: the seed runs pending migrations. It stops without writing demo data if the database holds any
business records that are not part of the demo dataset. No prescription files are created in staging.
Demo pharmacies serve pincode `000010`.

## Change demo passwords without reseeding
Set `STAGING_DEMO_PASSWORD`, `ALLOW_STAGING_DEMO_SEED=isolated-synthetic-staging` and, for the
read-only `demo-admin` account (no authenticator code), `STAGING_DEMO_ADMIN_ENABLED=true`. Deploy once
with the pre-deploy command `pnpm --filter @med-easy/api db:demo:passwords`, then restore
`db:migrate` and unset `ALLOW_STAGING_DEMO_SEED`. Demo records are not touched.
