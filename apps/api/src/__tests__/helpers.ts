import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { Pool } from 'pg';
import { DEV_PASSWORD, DEV_ADMIN_TOTP_SECRET, seed } from '../database/seed';
import { totp } from '../modules/auth/auth.service';

export const TEST_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://medeasy:medeasy_dev@localhost:5432/medeasy_test',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'test-session-secret-0123456789abcdef0123',
  ACTION_TOKEN_SECRET: 'test-action-secret-0123456789abcdef0123',
  PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret-0123456789',
  WHATSAPP_PROVIDER: 'mock',
  RX_MEDICINE_SALES_ENABLED: 'true',
  LOCAL_STORAGE_DIR: '/tmp/medeasy-test-uploads',
  APPLICATION_URL: 'http://localhost:3000',
} as unknown as NodeJS.ProcessEnv;

export async function resetDb() {
  const pool = new Pool({ connectionString: TEST_ENV.DATABASE_URL });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await seed(pool);
  return pool;
}
let ipCounter = 10;
export class Client {
  cookie = '';
  csrf = '';
  ip = `10.0.${ipCounter >> 8}.${ipCounter++ & 255}`;
  constructor(private app: INestApplication) {}
  private req(m: 'get' | 'post' | 'put' | 'delete', path: string) {
    const agent = request(this.app.getHttpServer());
    const r = agent[m](`/api/v1${path}`).set('X-Forwarded-For', this.ip);
    return this.cookie ? r.set('Cookie', this.cookie).set('X-CSRF-Token', this.csrf) : r;
  }
  get(p: string) {
    return this.req('get', p);
  }
  post(p: string, body: object = {}, headers: Record<string, string> = {}) {
    let r = this.req('post', p).send(body);
    for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
    return r;
  }
  put(p: string, body: object = {}) {
    return this.req('put', p).send(body);
  }
  delete(p: string) {
    return this.req('delete', p);
  }
  async login(email: string, totpCode?: string) {
    const r = await request(this.app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', this.ip)
      .send({ email, password: DEV_PASSWORD, totp: totpCode });
    if (r.status !== 200) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`);
    this.cookie = (r.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    this.csrf = r.body.data.csrfToken;
    return this;
  }
  loginAdmin() {
    return this.login('admin@demo.medeasy.test', totp(DEV_ADMIN_TOTP_SECRET));
  }
}
export const signWebhook = (body: object) => {
  const raw = JSON.stringify(body);
  return {
    raw,
    sig: createHmac('sha256', TEST_ENV.PAYMENT_WEBHOOK_SECRET!).update(raw).digest('hex'),
  };
};
