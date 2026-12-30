import type { Env } from '../config/env';

export const DEMO_ADMIN_EMAIL = 'demo-admin@demo.medeasy.test';

export const demoAdminEnabled = (env: Pick<Env, 'NODE_ENV' | 'STAGING_DEMO_ADMIN_ENABLED'>) =>
  env.NODE_ENV === 'staging' && env.STAGING_DEMO_ADMIN_ENABLED === 'true';

/** Everything the read-only demo admin may call. All other authenticated routes are refused. */
const ALLOWED = new Set([
  'GET /api/v1/auth/me',
  'POST /api/v1/auth/logout',
  'GET /api/v1/admin/overview',
  'GET /api/v1/admin/orders',
  'GET /api/v1/admin/pharmacies/pending',
  'GET /api/v1/admin/audit',
  'GET /api/v1/admin/security-events',
]);

export const demoAdminMayCall = (method: string, path: string) =>
  ALLOWED.has(`${method} ${path.replace(/\/+$/, '')}`);
