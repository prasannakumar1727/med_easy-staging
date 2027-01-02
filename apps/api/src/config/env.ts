import { z } from 'zod';
import { isValidUpiVpa } from '@med-easy/shared';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']),
  APPLICATION_URL: z.string().url().default('http://localhost:3000'),
  API_PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z
    .string()
    .url()
    .refine((value) => value.startsWith('redis://') || value.startsWith('rediss://')),
  SESSION_SECRET: z.string().min(32),
  ACTION_TOKEN_SECRET: z.string().min(32),
  SESSION_TTL_HOURS: z.coerce.number().default(12),
  DEV_LOGIN_ENABLED: z.enum(['true', 'false']).default('false'),
  STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('./uploads-local'),
  S3_BUCKET: z.string().optional().default(''),
  S3_REGION: z.string().optional().default('ap-south-1'),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).optional().default('true'),
  // 'false' (never in production) switches every file upload off, so no scanner or bucket is needed.
  FILE_UPLOADS_ENABLED: z.enum(['true', 'false']).default('true'),
  // Read-only, MFA-free demo admin. Honoured in staging only.
  STAGING_DEMO_ADMIN_ENABLED: z.enum(['true', 'false']).default('false'),
  CLAMAV_HOST: z.string().optional().default(''),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).optional().default(3310),
  PAYMENT_PROVIDER: z.enum(['mock', 'disabled']).default('mock'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16),
  UPI_PAYEE_VPA: z.string().trim().max(320).optional().default(''),
  UPI_PAYEE_NAME: z.string().trim().max(100).optional().default('Med Easy'),
  COD_ENABLED: z.enum(['true', 'false']).default('true'),
  SPLIT_DELIVERY_SUBSIDY_PAISE: z.string().regex(/^\d+$/).optional().default('0'),
  PENDING_PAYMENT_EXPIRY_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  EMAIL_PROVIDER: z.enum(['none', 'log', 'smtp']).default('none'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional().default(587),
  SMTP_SECURE: z.enum(['true', 'false']).optional().default('false'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().optional().default(''),
  WHATSAPP_PROVIDER: z.enum(['none', 'mock', 'cloud_api']).default('none'),
  // Google sign-in is offered only when both are set.
  GOOGLE_CLIENT_ID: z.string().trim().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().trim().optional().default(''),
  // Reverse geocoder for "Use my current location". 'none' switches the lookup off.
  GEOCODER_URL: z.string().optional().default('https://nominatim.openstreetmap.org/reverse'),
  RX_MEDICINE_SALES_ENABLED: z.enum(['true', 'false']).default('false'),
});
type EnvShape = z.infer<typeof schema>;
/** Class+interface merge so Env can be a Nest DI token while staying fully typed. */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class Env {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging, @typescript-eslint/no-empty-object-type
export interface Env extends EnvShape {}

export interface UpiConfigInfo {
  configured: boolean;
  payeeVpa: string | null;
  suppliedIdentifier: string | null;
  payeeName: string;
  vpaError: string | null;
  provider: string;
}

/** Validates the configured UPI receiving VPA without ever guessing or appending a bank handle. */
export function getUpiConfig(env: Pick<Env, 'UPI_PAYEE_VPA' | 'UPI_PAYEE_NAME' | 'PAYMENT_PROVIDER'>): UpiConfigInfo {
  const raw = (env.UPI_PAYEE_VPA ?? '').trim();
  const payeeName = (env.UPI_PAYEE_NAME ?? '').trim() || 'Med Easy';
  if (!raw) {
    return {
      configured: false,
      payeeVpa: null,
      suppliedIdentifier: null,
      payeeName,
      vpaError: 'UPI receiving VPA is not configured on the server.',
      provider: env.PAYMENT_PROVIDER,
    };
  }
  if (!isValidUpiVpa(raw)) {
    return {
      configured: false,
      payeeVpa: null,
      suppliedIdentifier: raw,
      payeeName,
      vpaError:
        'Incomplete or invalid UPI ID: a full VPA including the @handle (for example name@bank) is required.',
      provider: env.PAYMENT_PROVIDER,
    };
  }
  return {
    configured: true,
    payeeVpa: raw,
    suppliedIdentifier: raw,
    payeeName,
    vpaError: null,
    provider: env.PAYMENT_PROVIDER,
  };
}

export interface PublicUpiConfigInfo {
  configured: boolean;
  payeeName: string;
  vpaError: string | null;
  provider: string;
}

/** Public-safe UPI status for frontend JSON responses (never exposes the raw VPA string). */
export function publicUpiConfig(
  env: Pick<Env, 'UPI_PAYEE_VPA' | 'UPI_PAYEE_NAME' | 'PAYMENT_PROVIDER'>,
): PublicUpiConfigInfo {
  const full = getUpiConfig(env);
  return {
    configured: full.configured,
    payeeName: full.payeeName,
    vpaError: full.vpaError,
    provider: full.provider,
  };
}

/** Validates configuration at startup and refuses unsafe production setups. */
export function loadEnv(src: NodeJS.ProcessEnv = process.env): Env {
  return loadEnvInner(src) as Env;
}
function loadEnvInner(src: NodeJS.ProcessEnv): EnvShape {
  const r = schema.safeParse(src);
  if (!r.success) {
    const keys = r.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid configuration: ${keys}`);
  }
  const e = r.data;
  const prodLike = e.NODE_ENV === 'production' || e.NODE_ENV === 'staging';
  if (e.STORAGE_PROVIDER === 's3') {
    if (!e.S3_BUCKET || !e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY) {
      throw new Error('STORAGE_PROVIDER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY');
    }
  }
  if (e.EMAIL_PROVIDER === 'smtp' && (!e.SMTP_HOST || !e.SMTP_FROM)) {
    throw new Error('EMAIL_PROVIDER=smtp requires SMTP_HOST and SMTP_FROM');
  }
  if (e.NODE_ENV === 'production' && e.FILE_UPLOADS_ENABLED === 'false')
    throw new Error('FILE_UPLOADS_ENABLED=false is not supported in production');
  const uploadsOff = e.NODE_ENV === 'staging' && e.FILE_UPLOADS_ENABLED === 'false';
  // Railway's private network is already encrypted and is not reachable from the internet.
  const privateRedis =
    e.NODE_ENV === 'staging' && new URL(e.REDIS_URL).hostname.endsWith('.railway.internal');
  if (prodLike) {
    if (!src.REDIS_URL)
      throw new Error('REDIS_URL must be explicitly configured in staging/production');
    if (!e.REDIS_URL.startsWith('rediss://') && !privateRedis)
      throw new Error('TLS-protected REDIS_URL is required in staging/production');
    if (e.DEV_LOGIN_ENABLED === 'true')
      throw new Error('DEV_LOGIN_ENABLED must be false in staging/production');
    if (e.PAYMENT_PROVIDER === 'mock')
      throw new Error('Mock payments are not allowed in staging/production');
    if (e.WHATSAPP_PROVIDER === 'mock')
      throw new Error('Mock WhatsApp provider is not allowed in staging/production');
    if (e.STORAGE_PROVIDER === 'local' && !uploadsOff)
      throw new Error('Local storage adapter is not allowed in staging/production');
    if (e.WHATSAPP_PROVIDER === 'cloud_api')
      throw new Error('cloud_api WhatsApp provider is not implemented yet');
    if (!e.CLAMAV_HOST && !uploadsOff)
      throw new Error('A production malware scanner (CLAMAV_HOST) is required in staging/production');
  }
  return e;
}
