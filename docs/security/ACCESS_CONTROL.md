# Access control

Permissions are defined once in `packages/shared/src/rbac.ts`; the DB `roles/permissions/role_permissions` tables are seeded from it and the API guard checks the shared matrix. Pharmacy scope always comes from `pharmacy_memberships` (loaded server-side per request) and never from request bodies; foreign-tenant resources return 404.

| Capability                                | CUSTOMER | OWNER | MANAGER | PHARMACIST                                     | INV. STAFF | DELIVERY | SUPPORT | PLATFORM_ADMIN | COMPLIANCE |
| ----------------------------------------- | -------- | ----- | ------- | ---------------------------------------------- | ---------- | -------- | ------- | -------------- | ---------- |
| order.create / read.own / cancel.own      | Y        |       |         |                                                |            |          |         |                |            |
| prescription.upload / read.own            | Y        |       |         |                                                |            |          |         |                |            |
| prescription.review                       |          |       |         | Y (verified credential + own pharmacy's order) |            |          |         |                |            |
| inventory.read / adjust                   |          | Y     | Y       |                                                | Y          |          |         |                |            |
| order.accept / reject / prepare           |          | Y     | Y       |                                                |            |          |         |                |            |
| order.refund.request                      |          | Y     |         |                                                |            |          |         |                |            |
| refund.approve                            |          |       |         |                                                |            |          |         | Y              |            |
| pharmacy.approve (needs verified licence) |          |       |         |                                                |            |          |         | Y              | Y          |
| delivery.read.assigned / update           |          |       |         |                                                |            | Y        |         |                |            |
| audit.view / security.view                |          |       |         |                                                |            |          |         | Y              | Y          |

Privileged roles (PLATFORM_ADMIN, COMPLIANCE_ADMIN) must complete TOTP at login. Delivery partners never receive prescription or item data.
