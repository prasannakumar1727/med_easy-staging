# API

Live OpenAPI UI: `/api/docs` (non-production). Envelope: `{ "data": ..., }` / `{ "error": { code, message, requestId } }`. Mutations need cookie + `X-CSRF-Token`; checkout needs `Idempotency-Key`.
Groups: auth, catalogue, addresses, orders (+pay), payments (webhook, refunds), pharmacy (orders, inventory), whatsapp/actions, prescriptions, refills, delivery, admin, health. Swagger lists routes but request schemas are validated by Zod, not DTO classes, so schemas are not auto-documented.
