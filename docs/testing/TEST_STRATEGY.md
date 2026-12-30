# Test strategy

Unit: `apps/api/src/__tests__/shared.spec.ts`. Integration/security against real PostgreSQL: `security.e2e-spec.ts` (39 tests, resets `medeasy_test`). Browser: `tests/e2e/customer-flow.mjs` (mock providers). Not written: load tests, Playwright specs for pharmacist/admin flows.
