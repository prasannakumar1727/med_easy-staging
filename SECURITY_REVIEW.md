# Security review

## Scope and status

This is a focused review of the recent pharmacy listing/inventory, server-cart, pharmacist-review, and dashboard/API changes together with the previously implemented configuration hardening. It is not a full application security audit, production certification, or legal/regulatory approval. PostgreSQL-backed behavior could not be exercised in this workspace.

## Controls present in the implementation

- API controllers use the existing permission guards and derive customer/pharmacy scope from the authenticated principal. Admin overview/order, pharmacy dashboard/inventory/profile, and pharmacist endpoints do not rely on frontend role checks.
- Customer carts are keyed by authenticated user ID. Mutations check listing availability, run transactionally, and lock the customer cart row to serialize single-pharmacy checks. Carts do not reserve stock; checkout revalidates and reserves it.
- Pharmacy inventory edits are scoped to active membership, protect reserved quantities, and record stock movements and audit events. WhatsApp preferences are pharmacy-scoped and privileged; no real WhatsApp sending is claimed.
- Pharmacist queue/review/history APIs require verified pharmacist authorization and pharmacy scope. Documents are fetched through an authenticated API route and displayed from a private browser blob URL; no public prescription URL is issued.
- Production/staging reject mock payments, local storage, unimplemented S3, mock WhatsApp, and development malware scanning. The EICAR scanner is a development/test stub only.
- API throttling uses atomic Redis-backed distributed storage and fails closed if Redis is unavailable. Production CSP uses a per-request nonce and does not permit `unsafe-inline`.
- `RX_MEDICINE_SALES_ENABLED` remains false in application defaults and Docker Compose.

## Verification limits and outstanding security work

- API type-check/build/lint and focused unit tests pass. The cart ownership/cross-pharmacy/concurrency integration test was added but not run: PostgreSQL at `localhost:5432` is unavailable. Redis at `localhost:6379` is also unavailable, so live distributed throttling has not been validated.
- No authenticated browser session or live backend was available for end-to-end authorization or screenshot-based workflow verification.
- Complete password reset/verification, MFA enrolment/recovery, critical-action reauthentication, tenant RLS/least-privilege database roles, consent/deletion workflows, and comprehensive IDOR coverage remain outstanding.
- Review trusted-proxy topology before deployment. Docker, container scanning, secret scanning, and infrastructure deployment were not executed as part of this checkpoint.
- Real payment, S3, malware scanning, and WhatsApp integrations are not implemented. Production/staging remain blocked until supported providers are implemented, tested, and approved.

Do not interpret this review as permission to enable Rx sales or to launch the service.
