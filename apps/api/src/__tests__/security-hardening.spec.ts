import { loadEnv } from '../config/env';
import { createPaymentProvider } from '../modules/payments/payments.service';
import {
  createScanner,
  createStorageProvider,
  devScanner,
  LocalStorage,
} from '../modules/prescriptions/storage';

const BASE_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://medeasy:medeasy_dev@localhost:5432/medeasy',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'session-secret-012345678901234567890123',
  ACTION_TOKEN_SECRET: 'action-secret-012345678901234567890123',
  PAYMENT_WEBHOOK_SECRET: 'webhook-secret-0123456789',
};

describe('unsafe provider configurations', () => {
  it('requires an explicit runtime environment and defaults Rx sales off', () => {
    expect(loadEnv(BASE_ENV).RX_MEDICINE_SALES_ENABLED).toBe('false');
    const missingEnvironment = { ...BASE_ENV };
    delete missingEnvironment.NODE_ENV;
    expect(() => loadEnv(missingEnvironment)).toThrow(/NODE_ENV/);
  });

  it.each(['staging', 'production'] as const)('%s rejects the mock payment provider', (nodeEnv) => {
    expect(() =>
      loadEnv({
        ...BASE_ENV,
        NODE_ENV: nodeEnv,
        REDIS_URL: 'rediss://redis.example.test:6379',
        STORAGE_PROVIDER: 'local',
        WHATSAPP_PROVIDER: 'none',
      }),
    ).toThrow(/Mock payments are not allowed/);
    expect(() =>
      createPaymentProvider({
        ...loadEnv(BASE_ENV),
        NODE_ENV: nodeEnv,
      }),
    ).toThrow(/Mock payments are not allowed/);
  });

  it('requires complete S3 credentials when STORAGE_PROVIDER=s3', () => {
    expect(() => loadEnv({ ...BASE_ENV, STORAGE_PROVIDER: 's3' })).toThrow(
      /S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY/,
    );
    expect(() =>
      createStorageProvider({
        ...loadEnv(BASE_ENV),
        STORAGE_PROVIDER: 's3',
      }),
    ).toThrow(/S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY/);
  });

  it('allows local storage and the EICAR scanner only in development/test', async () => {
    const env = loadEnv(BASE_ENV);
    expect(createStorageProvider(env)).toBeInstanceOf(LocalStorage);
    expect(createScanner('development')).toBe(devScanner);
    expect(createScanner('test')).toBe(devScanner);
    await expect(devScanner.scan(Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE'))).resolves.toBe(
      'INFECTED',
    );
    expect(() => createStorageProvider({ ...env, NODE_ENV: 'production' })).toThrow(
      /Local storage adapter is not allowed/,
    );
    expect(() => createScanner('staging')).toThrow(/CLAMAV_HOST/);
    expect(() => createScanner('production')).toThrow(/CLAMAV_HOST/);
  });

  it('requires TLS-protected Redis configuration in staging/production', () => {
    expect(() =>
      loadEnv({
        ...BASE_ENV,
        NODE_ENV: 'production',
        REDIS_URL: 'redis://redis.example.test:6379',
      }),
    ).toThrow(/TLS-protected REDIS_URL/);
  });
});
