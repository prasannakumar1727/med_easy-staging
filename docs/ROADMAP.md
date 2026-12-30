# Engineering roadmap

This roadmap preserves the existing Next.js / NestJS modular monolith, `pg` repositories, and forward-only SQL migrations. It does not imply a launch date or regulatory approval.

## Priority 1 — Core operations

- **Implemented in this checkpoint:** the six role screens in the existing web app; live admin and pharmacy overview data; order monitoring; inventory search/edit/adjustment; existing pharmacy listing/batch receiving; pharmacy profile/staff membership controls; pharmacist private document review and review history; privacy-safe WhatsApp settings/queue; and customer server-cart/checkout.
- **Added migration:** `apps/api/db/migrations/003_customer_carts.sql`. Its API/integration behavior is not verified against PostgreSQL in this workspace.
- **Next:** pharmacy locations, service areas, operating hours, private documents, and fuller staff management.
- Add fulfilment item, delivery event, and proof records; complete delivery assignment UI.
- Add pharmacist clarification conversations.
- Add customer account, categories, consent and deletion-request workflows.
- Add admin user/support workflows.
- Add notification jobs and transactional outbox.

## Priority 2 — Security hardening

- Password reset and account verification; complete MFA enrolment/recovery and critical-action reauthentication.
- PostgreSQL tenant RLS where appropriate, least-privilege roles, distributed Redis rate limiting, proxy/IP configuration review, CSP tightening, and session revocation/expiration.
- Complete consent and deletion controls plus backend authorization/IDOR regression coverage.

## Priority 3 — Reliability and integrations

- Storage provider abstraction with local and configurable S3 adapters, private document access, and upload validation.
- Retryable/idempotent outbox notifications, payment reconciliation foundation, and stale pending-payment expiry.
- Refill-cycle restart after confirmed fulfilment, delivery event/proof persistence, and complete API schemas.
- Keep payment/WhatsApp providers configurable; do not claim live integrations until configured and tested.

## Priority 4 — Testing and deployment

- Maintainable Playwright workflows for customer, pharmacy, pharmacist, delivery, and admin roles.
- Cross-pharmacy denial, concurrent inventory reservations, payment replay, prescription authorization, and refill scheduling tests.
- Docker Compose, load tests, container/secret scanning, monitoring integration points, recovery documentation, and AWS/Terraform foundation.

## Non-negotiable guardrails

- Keep `RX_MEDICINE_SALES_ENABLED=false`.
- Never auto-approve prescriptions, substitute medicines, or create/charge refill orders.
- Do not enable live payments or WhatsApp sending without approved provider configuration.
- Keep NTG unimplemented until clarified; obtain legal and business approvals before launch.
