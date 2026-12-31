import type { Env } from '../config/env';

export const DEMO_ADMIN_EMAIL = 'demo-admin@demo.medeasy.test';

export const demoAdminEnabled = (env: Pick<Env, 'NODE_ENV' | 'STAGING_DEMO_ADMIN_ENABLED'>) =>
  env.NODE_ENV === 'staging' && env.STAGING_DEMO_ADMIN_ENABLED === 'true';

/**
 * Pharmacist and inventory duties belong to the Pharmacy Owner, so staging refuses sign-in to the
 * separate seeded logins. The user rows stay in place for existing records and audit history.
 */
export const retiredDemoLogin = (env: Pick<Env, 'NODE_ENV'>, email: string) =>
  env.NODE_ENV === 'staging' && /^(pharmacist|inventory)\d{2}@demo\.medeasy\.test$/.test(email);

/** Everything the read-only demo admin may call. All other authenticated routes are refused. */
const ALLOWED = new Set([
  'GET /api/v1/auth/me',
  'POST /api/v1/auth/logout',
  'GET /api/v1/admin/overview',
  'GET /api/v1/admin/orders',
  'GET /api/v1/admin/pharmacies/pending',
  'GET /api/v1/admin/audit',
  'GET /api/v1/admin/security-events',
  // These lists are narrowed to synthetic demo records for this account.
  'GET /api/v1/admin/support/tickets',
  'GET /api/v1/admin/notifications',
  'GET /api/v1/admin/reconciliation/summary',
  'GET /api/v1/admin/settlements',
  'GET /api/v1/admin/onboarding',
]);

export const demoAdminMayCall = (method: string, path: string) =>
  ALLOWED.has(`${method} ${path.replace(/\/+$/, '')}`);
