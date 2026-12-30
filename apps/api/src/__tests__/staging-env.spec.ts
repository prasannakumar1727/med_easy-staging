import { loadEnv } from '../config/env';

const base = {
  NODE_ENV: 'staging',
  DATABASE_URL: 'postgres://db.internal/railway',
  REDIS_URL: 'redis://redis.railway.internal:6379',
  SESSION_SECRET: 'x'.repeat(32),
  ACTION_TOKEN_SECRET: 'y'.repeat(32),
  PAYMENT_WEBHOOK_SECRET: 'z'.repeat(16),
  PAYMENT_PROVIDER: 'disabled',
  FILE_UPLOADS_ENABLED: 'false',
};

describe('staging without upload infrastructure', () => {
  it('starts only with uploads switched off', () => {
    expect(() => loadEnv(base)).not.toThrow();
    expect(() => loadEnv({ ...base, FILE_UPLOADS_ENABLED: 'true' })).toThrow();
  });

  it('keeps production and public Redis strict', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => loadEnv({ ...base, REDIS_URL: 'redis://redis.example.com:6379' })).toThrow(/TLS/);
  });
});
