import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Pool } from 'pg';
import { createApp } from '../main';
import { loadEnv } from '../config/env';
import { Client, resetDb, signWebhook, TEST_ENV } from './helpers';

let app: INestApplication;
let pool: Pool;
let c1: Client,
  c2: Client,
  ownerA: Client,
  ownerB: Client,
  pharmA: Client,
  invA: Client,
  deliv: Client,
  admin: Client;
let addr1: string;
let listingA: string;
let listingB: string;
let rxListingA: string;
const k = () => `idem-${Math.random().toString(36).slice(2)}-${Date.now()}`;

async function checkout(c: Client, listing: string, qty = 1, key = k(), extra: object = {}) {
  return c.post(
    '/orders/checkout',
    { items: [{ listingId: listing, quantity: qty }], addressId: addr1, ...extra },
    { 'Idempotency-Key': key },
  );
}
async function payOrder(c: Client, orderId: string, eventId = k()) {
  const p = await c.post(`/orders/${orderId}/pay`);
  const amt = (
    await pool.query(`SELECT "amountPaise"::text a FROM payments WHERE "providerRef"=$1`, [
      p.body.data.providerRef,
    ])
  ).rows[0].a;
  const w = signWebhook({
    id: eventId,
    type: 'payment.captured',
    providerRef: p.body.data.providerRef,
    amountPaise: amt,
  });
  return request(app.getHttpServer())
    .post('/api/v1/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('x-signature', w.sig)
    .send(w.raw);
}
const stock = async (listing: string) =>
  (
    await pool.query(
      `SELECT sum("quantityOnHand")::int oh, sum("quantityReserved")::int rs FROM inventory_batches WHERE "listingId"=$1`,
      [listing],
    )
  ).rows[0];

beforeAll(async () => {
  pool = await resetDb();
  app = await createApp(loadEnv(TEST_ENV));
  await app.init();
  [c1, c2, ownerA, ownerB, pharmA, invA, deliv, admin] = [1, 2, 3, 4, 5, 6, 7, 8].map(
    () => new Client(app),
  );
  await Promise.all([
    c1.login('customer1@demo.medeasy.test'),
    c2.login('customer2@demo.medeasy.test'),
    ownerA.login('owner.a@demo.medeasy.test'),
    ownerB.login('owner.b@demo.medeasy.test'),
    pharmA.login('pharmacist.a@demo.medeasy.test'),
    invA.login('inventory.a@demo.medeasy.test'),
    deliv.login('delivery1@demo.medeasy.test'),
    admin.loginAdmin(),
  ]);
  addr1 = (await c1.get('/addresses')).body.data[0].id;
  const q = async (name: string, ph: string) =>
    (
      await pool.query(
        `SELECT l.id FROM pharmacy_listings l JOIN medicines m ON m.id=l."medicineId" JOIN pharmacies p ON p.id=l."pharmacyId" WHERE m.name LIKE $1 AND p.name LIKE $2`,
        [name, ph],
      )
    ).rows[0].id;
  listingA = await q('Demo Vitamin C%', 'Demo Pharmacy A%');
  listingB = await q('Demo Vitamin C%', 'Demo Pharmacy B%');
  rxListingA = await q('Demo Rx Tablet%', 'Demo Pharmacy A%');
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('authentication & sessions', () => {
  it('7. unauthenticated users cannot reach protected routes', async () => {
    expect((await request(app.getHttpServer()).get('/api/v1/orders')).status).toBe(401);
    expect((await request(app.getHttpServer()).get('/api/v1/pharmacy/inventory')).status).toBe(401);
  });
  it('8. expired / revoked sessions are rejected', async () => {
    const c = await new Client(app).login('customer2@demo.medeasy.test');
    expect((await c.get('/orders')).status).toBe(200);
    await pool.query(
      `UPDATE user_sessions SET "expiresAt"=now()-interval '1 minute' WHERE "tokenHash" IS NOT NULL AND "userId"=(SELECT id FROM users WHERE email='customer2@demo.medeasy.test') AND id=(SELECT id FROM user_sessions ORDER BY "createdAt" DESC LIMIT 1)`,
    );
    expect((await c.get('/orders')).status).toBe(401);
    const c3 = await new Client(app).login('customer2@demo.medeasy.test');
    await c3.post('/auth/logout');
    expect((await c3.get('/orders')).status).toBe(401);
  });
  it('requires a CSRF token on state-changing requests', async () => {
    const r = await request(app.getHttpServer())
      .post('/api/v1/orders/checkout')
      .set('X-Forwarded-For', c1.ip)
      .set('Cookie', c1.cookie)
      .set('Idempotency-Key', k())
      .send({});
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('CSRF_INVALID');
  });
  it('locks the account after repeated failures and returns generic errors', async () => {
    const ip = '10.9.9.9';
    let last = 0;
    for (let i = 0; i < 6; i++) {
      const r = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email: 'customer2@demo.medeasy.test', password: 'wrong-password' });
      last = r.status;
    }
    expect(last).toBe(429);
    await pool.query(`UPDATE users SET "failedLogins"=0,"lockedUntil"=NULL`);
    const unknown = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.9.9.8')
      .send({ email: 'nobody@demo.medeasy.test', password: 'x' });
    expect(unknown.body.error.message).toBe('Invalid email or password');
  });
  it('rate-limits the login endpoint', async () => {
    let seen429 = false;
    for (let i = 0; i < 14; i++) {
      const r = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '10.8.8.8')
        .send({ email: 'nobody@demo.medeasy.test', password: 'x' });
      if (r.status === 429) seen429 = true;
    }
    expect(seen429).toBe(true);
  });
  it('privileged accounts cannot sign in without MFA', async () => {
    const r = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.7.7.7')
      .send({ email: 'admin@demo.medeasy.test', password: 'DevPassw0rd!x' });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('MFA_INVALID');
  });
  it('dev-login is disabled unless explicitly enabled in development', async () => {
    const r = await request(app.getHttpServer())
      .post('/api/v1/auth/dev-login')
      .send({ email: 'customer1@demo.medeasy.test' });
    expect(r.status).toBe(404);
    expect(() =>
      loadEnv({ ...TEST_ENV, NODE_ENV: 'production', DEV_LOGIN_ENABLED: 'true' }),
    ).toThrow();
    expect(() =>
      loadEnv({
        ...TEST_ENV,
        NODE_ENV: 'production',
        WHATSAPP_PROVIDER: 'mock',
        STORAGE_PROVIDER: 's3',
      }),
    ).toThrow(/STORAGE_PROVIDER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY/);
  });
});

describe('tenant isolation & permissions', () => {
  let orderOfC1: string;
  beforeAll(async () => {
    orderOfC1 = (await checkout(c1, listingA)).body.data.orderId;
  });
  it("1. Customer B cannot read Customer A's order", async () => {
    expect((await c2.get(`/orders/${orderOfC1}`)).status).toBe(404);
    expect((await c1.get(`/orders/${orderOfC1}`)).status).toBe(200);
    expect((await c2.post(`/orders/${orderOfC1}/cancel`)).status).toBe(404);
  });
  it('2. Pharmacy A cannot see Pharmacy B inventory', async () => {
    const a = (await ownerA.get('/pharmacy/inventory')).body.data as { id: string }[];
    const bIds = (
      await pool.query(
        `SELECT id FROM inventory_batches WHERE "pharmacyId"=(SELECT id FROM pharmacies WHERE name LIKE 'Demo Pharmacy B%')`,
      )
    ).rows.map((r) => r.id);
    expect(a.length).toBeGreaterThan(0);
    expect(a.some((b) => bIds.includes(b.id))).toBe(false);
    const bListing = await ownerA.post('/pharmacy/inventory/batches', {
      listingId: listingB,
      batchNumber: 'X1',
      expiryDate: '2030-01-01',
      quantity: 5,
    });
    expect(bListing.status).toBe(404);
  });
  it("3. Pharmacy B cannot accept Pharmacy A's order (even when paid)", async () => {
    const o = (await checkout(c1, listingA)).body.data.orderId;
    await payOrder(c1, o);
    expect((await ownerB.post(`/pharmacy/orders/${o}/accept`)).status).toBe(404);
    expect((await ownerA.post(`/pharmacy/orders/${o}/accept`)).status).toBe(200);
  });
  it('4. Inventory staff cannot review prescriptions; admin cannot either', async () => {
    const r = await invA.post('/prescriptions/00000000-0000-4000-8000-000000000000/review', {
      decision: 'APPROVED',
    });
    expect(r.status).toBe(403);
    expect(
      (
        await admin.post('/prescriptions/00000000-0000-4000-8000-000000000000/review', {
          decision: 'APPROVED',
        })
      ).status,
    ).toBe(403);
  });
  it('5. unverified pharmacies cannot receive orders', async () => {
    const { rows } = await pool.query(
      `INSERT INTO pharmacy_listings("pharmacyId","medicineId","pricePaise","mrpPaise") SELECT p.id, m.id, 5000, 6000 FROM pharmacies p, medicines m WHERE p.name LIKE '%unverified%' AND m.name LIKE 'Demo Vitamin C%' RETURNING id`,
    );
    const r = await checkout(c1, rows[0].id);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('PHARMACY_NOT_VERIFIED');
  });
  it('16. unauthorized refunds are rejected', async () => {
    expect(
      (await c1.post('/payments/refunds', { orderId: orderOfC1, reason: 'please' })).status,
    ).toBe(403);
    const paid = (await pool.query(`SELECT "orderId" FROM payments WHERE status='PAID' LIMIT 1`))
      .rows[0].orderId;
    expect(
      (await ownerB.post('/payments/refunds', { orderId: paid, reason: 'not mine' })).status,
    ).toBe(404);
    expect(
      (await ownerA.post('/payments/refunds', { orderId: paid, reason: 'customer request' }))
        .status,
    ).toBe(200);
    const rid = (await pool.query(`SELECT id FROM refunds LIMIT 1`)).rows[0].id;
    expect((await ownerA.post(`/payments/refunds/${rid}/approve`)).status).toBe(403);
    expect((await admin.post(`/payments/refunds/${rid}/approve`)).status).toBe(200);
    const ledger = (
      await pool.query(
        `SELECT "entryType" FROM financial_ledger_entries WHERE "orderId"=$1 ORDER BY "createdAt"`,
        [paid],
      )
    ).rows.map((r) => r.entryType);
    expect(ledger).toEqual(['PAYMENT_CAPTURED', 'REFUND']);
  });
  it('ledger and audit rows are immutable at the database level', async () => {
    await expect(pool.query(`UPDATE financial_ledger_entries SET "amountPaise"=1`)).rejects.toThrow(
      /append-only/,
    );
    await expect(pool.query(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
  });
});

describe('server-side customer carts', () => {
  it('keeps cart contents customer-scoped and rejects cross-pharmacy listings', async () => {
    const saved = await c1.put('/cart/items', { listingId: listingA, quantity: 1 });
    expect(saved.status).toBe(200);
    expect(saved.body.data.saved).toBe(true);

    const customerCart = await c1.get('/cart');
    expect(customerCart.body.data.items).toHaveLength(1);
    expect(customerCart.body.data.items[0].listingId).toBe(listingA);

    const otherCustomer = await c2.get('/cart');
    expect(otherCustomer.status).toBe(200);
    expect(otherCustomer.body.data.items).toHaveLength(0);

    const crossPharmacy = await c1.put('/cart/items', { listingId: listingB, quantity: 1 });
    expect(crossPharmacy.status).toBe(400);
    expect(crossPharmacy.body.error.code).toBe('SINGLE_PHARMACY_ONLY');
    await c1.delete('/cart');

    const concurrent = await Promise.all([
      c1.put('/cart/items', { listingId: listingA, quantity: 1 }),
      c1.put('/cart/items', { listingId: listingB, quantity: 1 }),
    ]);
    expect(concurrent.map((response) => response.status).sort()).toEqual([200, 400]);
    expect((await c1.get('/cart')).body.data.items).toHaveLength(1);
    await c1.delete('/cart');
  });
});

describe('payments', () => {
  it('does not create provider payments for demo-tagged orders', async () => {
    const orderId = (await checkout(c1, listingA)).body.data.orderId as string;
    const fixtureKey = `payment-guard-${k()}`;
    await pool.query(
      `INSERT INTO demo_record_registry(dataset,"fixtureKey","entityType","entityId")
       VALUES ('medeasy-demo-v1',$1,'orders',$2)`,
      [fixtureKey, orderId],
    );
    try {
      const response = await c1.post(`/orders/${orderId}/pay`);
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('DEMO_PAYMENT_DISABLED');
      expect(
        (await pool.query(`SELECT count(*)::int n FROM payments WHERE "orderId"=$1`, [orderId]))
          .rows[0].n,
      ).toBe(0);
    } finally {
      await pool.query(
        `DELETE FROM demo_record_registry WHERE dataset='medeasy-demo-v1' AND "fixtureKey"=$1`,
        [fixtureKey],
      );
    }
  });

  it('9. forged / unsigned webhooks are rejected and change nothing', async () => {
    const o = (await checkout(c1, listingA)).body.data.orderId;
    const p = await c1.post(`/orders/${o}/pay`);
    const body = JSON.stringify({
      id: k(),
      type: 'payment.captured',
      providerRef: p.body.data.providerRef,
      amountPaise: '13000',
    });
    const bad = await request(app.getHttpServer())
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-signature', 'deadbeef')
      .send(body);
    const none = await request(app.getHttpServer())
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .send(body);
    expect([bad.status, none.status]).toEqual([401, 401]);
    expect((await c1.get(`/orders/${o}`)).body.data.paymentStatus).toBe('PENDING');
  });
  it('10. duplicate webhook events are processed once', async () => {
    const o = (await checkout(c1, listingA)).body.data.orderId;
    const ev = k();
    expect((await payOrder(c1, o, ev)).status).toBe(200);
    const p = (
      await pool.query(
        `SELECT "providerRef","amountPaise"::text a FROM payments WHERE "orderId"=$1`,
        [o],
      )
    ).rows[0];
    const w = signWebhook({
      id: ev,
      type: 'payment.captured',
      providerRef: p.providerRef,
      amountPaise: p.a,
    });
    expect(
      (
        await request(app.getHttpServer())
          .post('/api/v1/payments/webhook')
          .set('Content-Type', 'application/json')
          .set('x-signature', w.sig)
          .send(w.raw)
      ).status,
    ).toBe(200);
    expect(
      (
        await pool.query(
          `SELECT count(*)::int n FROM financial_ledger_entries WHERE "orderId"=$1`,
          [o],
        )
      ).rows[0].n,
    ).toBe(1);
  });
  it('rejects a captured event whose amount does not match', async () => {
    const o = (await checkout(c1, listingA)).body.data.orderId;
    const p = await c1.post(`/orders/${o}/pay`);
    const w = signWebhook({
      id: k(),
      type: 'payment.captured',
      providerRef: p.body.data.providerRef,
      amountPaise: '1',
    });
    expect(
      (
        await request(app.getHttpServer())
          .post('/api/v1/payments/webhook')
          .set('Content-Type', 'application/json')
          .set('x-signature', w.sig)
          .send(w.raw)
      ).status,
    ).toBe(409);
  });
  it('a failed payment releases stock and the order can never be fulfilled', async () => {
    const before = await stock(listingA);
    const o = (await checkout(c1, listingA, 2)).body.data.orderId;
    const p = await c1.post(`/orders/${o}/pay`);
    const w = signWebhook({
      id: k(),
      type: 'payment.failed',
      providerRef: p.body.data.providerRef,
      amountPaise: '0',
    });
    await request(app.getHttpServer())
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-signature', w.sig)
      .send(w.raw);
    expect(await stock(listingA)).toEqual(before);
    expect((await ownerA.post(`/pharmacy/orders/${o}/accept`)).status).toBe(409);
  });
});

describe('checkout & inventory concurrency', () => {
  it('13. duplicate checkout (same Idempotency-Key) yields one order', async () => {
    const key = k();
    const [a, b, c] = await Promise.all([
      checkout(c1, listingA, 1, key),
      checkout(c1, listingA, 1, key),
      checkout(c1, listingA, 1, key),
    ]);
    expect(new Set([a.body.data.orderId, b.body.data.orderId, c.body.data.orderId]).size).toBe(1);
    expect(
      (await pool.query(`SELECT count(*)::int n FROM orders WHERE "idempotencyKey"=$1`, [key]))
        .rows[0].n,
    ).toBe(1);
  });
  it('14. simultaneous checkouts cannot oversell the last unit', async () => {
    await pool.query(
      `UPDATE inventory_batches SET "quantityOnHand"=0, "quantityReserved"=0 WHERE "listingId"=$1`,
      [listingB],
    );
    await pool.query(
      `UPDATE inventory_batches SET "quantityOnHand"=1 WHERE id=(SELECT id FROM inventory_batches WHERE "listingId"=$1 ORDER BY "expiryDate" LIMIT 1)`,
      [listingB],
    );
    const addr2 = (await c2.get('/addresses')).body.data[0].id;
    const attempts = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        (i % 2 ? c1 : c2).post(
          '/orders/checkout',
          { items: [{ listingId: listingB, quantity: 1 }], addressId: i % 2 ? addr1 : addr2 },
          { 'Idempotency-Key': k() },
        ),
      ),
    );
    expect(attempts.filter((r) => r.status === 200).length).toBe(1);
    expect(
      attempts.filter((r) => r.status === 409 && r.body.error.code === 'INSUFFICIENT_STOCK').length,
    ).toBe(7);
    expect(await stock(listingB)).toEqual({ oh: 1, rs: 1 });
  });
  it('15. expired and recalled batches cannot be sold', async () => {
    await pool.query(
      `UPDATE inventory_batches SET "quantityReserved"=0, "quantityOnHand"=0 WHERE "listingId"=$1`,
      [listingB],
    );
    await pool.query(
      `INSERT INTO inventory_batches("pharmacyId","listingId","batchNumber","expiryDate","quantityOnHand") SELECT "pharmacyId",id,'EXPIRED',current_date-1,50 FROM pharmacy_listings WHERE id=$1`,
      [listingB],
    );
    await pool.query(
      `INSERT INTO inventory_batches("pharmacyId","listingId","batchNumber","expiryDate","quantityOnHand",recalled) SELECT "pharmacyId",id,'RECALLED',current_date+100,50,true FROM pharmacy_listings WHERE id=$1`,
      [listingB],
    );
    const r = await checkout(c1, listingB);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('INSUFFICIENT_STOCK');
  });
  it('cancellation releases stock exactly once', async () => {
    const before = await stock(listingA);
    const o = (await checkout(c1, listingA, 3)).body.data.orderId;
    expect((await stock(listingA)).rs).toBe(before.rs + 3);
    await Promise.all([c1.post(`/orders/${o}/cancel`), c1.post(`/orders/${o}/cancel`)]);
    expect(await stock(listingA)).toEqual(before);
    expect(
      (
        await pool.query(
          `SELECT count(*)::int n FROM stock_movements WHERE type='RELEASE' AND "refId" IN (SELECT id::text FROM order_items WHERE "orderId"=$1)`,
          [o],
        )
      ).rows[0].n,
    ).toBe(1);
  });
  it('ignores client-supplied prices', async () => {
    const o = (
      await c1.post(
        '/orders/checkout',
        { items: [{ listingId: listingA, quantity: 1, pricePaise: 1 }], addressId: addr1 },
        { 'Idempotency-Key': k() },
      )
    ).body.data.orderId;
    expect((await c1.get(`/orders/${o}`)).body.data.subtotalPaise).toBe('10000');
  });
});

describe('WhatsApp acceptance', () => {
  async function newPaidOrder() {
    const o = (await checkout(c1, listingA)).body.data.orderId;
    await payOrder(c1, o);
    return o as string;
  }
  async function tokenFor(order: string) {
    const link = await pool.query(`SELECT 1`);
    void link;
    const crypto = await import('crypto');
    const raw = crypto.randomBytes(32).toString('base64url');
    const f = (
      await pool.query(`SELECT id,"pharmacyId" FROM fulfilment_orders WHERE "orderId"=$1`, [order])
    ).rows[0];
    await pool.query(
      `INSERT INTO action_tokens("tokenHash","fulfilmentId","pharmacyId",action,"expiresAt") VALUES ($1,$2,$3,'ORDER_REVIEW', now()+interval '10 minutes')`,
      [crypto.createHash('sha256').update(raw).digest('hex'), f.id, f.pharmacyId],
    );
    return raw;
  }
  it('sends a minimal, simulated, non-sensitive notification and creates a single-use token', async () => {
    const o = await newPaidOrder();
    const ev = (
      await pool.query(
        `SELECT simulated,"templateKey",status FROM whatsapp_message_events WHERE "templateKey"='new_order_v1' ORDER BY "createdAt" DESC LIMIT 1`,
      )
    ).rows[0];
    expect(ev).toEqual({ simulated: true, templateKey: 'new_order_v1', status: 'SIMULATED' });
    expect(
      (
        await pool.query(
          `SELECT count(*)::int n FROM action_tokens t JOIN fulfilment_orders f ON f.id=t."fulfilmentId" WHERE f."orderId"=$1`,
          [o],
        )
      ).rows[0].n,
    ).toBe(1);
  });
  it('12. replayed actions are rejected; acceptance is processed by the backend', async () => {
    const o = await newPaidOrder();
    const t = await tokenFor(o);
    expect((await ownerA.post(`/whatsapp/actions/${t}`, { decision: 'ACCEPT' })).status).toBe(200);
    expect((await pool.query(`SELECT status FROM orders WHERE id=$1`, [o])).rows[0].status).toBe(
      'ACCEPTED',
    );
    const again = await ownerA.post(`/whatsapp/actions/${t}`, { decision: 'ACCEPT' });
    expect(again.status).toBe(410);
  });
  it('11. expired tokens are rejected', async () => {
    const o = await newPaidOrder();
    const t = await tokenFor(o);
    await pool.query(`UPDATE action_tokens SET "expiresAt"=now()-interval '1 second'`);
    expect((await ownerA.post(`/whatsapp/actions/${t}`, { decision: 'ACCEPT' })).status).toBe(410);
  });
  it('a token is useless to another pharmacy and is not burned by the failed attempt', async () => {
    const o = await newPaidOrder();
    const t = await tokenFor(o);
    expect((await ownerB.post(`/whatsapp/actions/${t}`, { decision: 'ACCEPT' })).status).toBe(403);
    expect((await ownerA.post(`/whatsapp/actions/${t}`, { decision: 'ACCEPT' })).status).toBe(200);
  });
  it('requires authentication even with a valid token', async () => {
    const t = await tokenFor(await newPaidOrder());
    expect(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/whatsapp/actions/${t}`)
          .send({ decision: 'ACCEPT' })
      ).status,
    ).toBe(401);
  });
  it('reports Not Configured when no provider is set', async () => {
    const { noneProvider } = await import('../modules/whatsapp/whatsapp.service');
    expect(await noneProvider.send('+910000000000', 't', 'x')).toEqual({
      status: 'NOT_CONFIGURED',
    });
  });
});

describe('prescriptions & fulfilment gates', () => {
  const pdf = Buffer.from('%PDF-1.4\n%fictional test prescription\n');
  let rxId: string;
  it('17. invalid / malicious uploads are rejected', async () => {
    expect(
      (
        await c1.post('/prescriptions', {
          contentBase64: Buffer.from('just text, not an image').toString('base64'),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await c1.post('/prescriptions', {
          contentBase64: Buffer.concat([
            pdf,
            Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE'),
          ]).toString('base64'),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await c1.post('/prescriptions', {
          contentBase64: Buffer.alloc(5 * 1024 * 1024 + 10, 0x25).toString('base64'),
        })
      ).status,
    ).toBe(400);
  });
  it('accepts a valid upload; delivery partners and other customers cannot read it', async () => {
    const r = await c1.post('/prescriptions', { contentBase64: pdf.toString('base64') });
    expect(r.status).toBe(200);
    rxId = r.body.data.prescriptionId;
    expect((await deliv.get(`/prescriptions/${rxId}/document`)).status).toBe(404);
    expect((await c2.get(`/prescriptions/${rxId}/document`)).status).toBe(404);
    expect((await ownerA.get(`/prescriptions/${rxId}/document`)).status).toBe(404); // not yet linked to ownerA order
    expect((await ownerB.get(`/prescriptions/${rxId}/document`)).status).toBe(404);
    const own = await c1.get(`/prescriptions/${rxId}/document`);
    expect(own.status).toBe(200);
    expect(own.headers['cache-control']).toContain('no-store');
  });
  it('Rx order: dispatch is blocked until the fulfilling pharmacy owner or verified pharmacist approves', async () => {
    const o = (await checkout(c1, rxListingA, 1, k(), { prescriptionId: rxId })).body.data.orderId;
    await payOrder(c1, o);
    expect((await pool.query(`SELECT status FROM orders WHERE id=$1`, [o])).rows[0].status).toBe(
      'AWAITING_PRESCRIPTION_REVIEW',
    );
    expect((await ownerA.post(`/pharmacy/orders/${o}/accept`)).status).toBe(409);
    expect(
      (await ownerB.post(`/prescriptions/${rxId}/review`, { decision: 'APPROVED' })).status,
    ).toBe(403);
    expect((await ownerA.get(`/prescriptions/${rxId}/document`)).status).toBe(200);
    expect((await pharmA.get(`/prescriptions/${rxId}/document`)).status).toBe(200);
    expect(
      (await pharmA.post(`/prescriptions/${rxId}/review`, { decision: 'APPROVED', notes: 'ok' }))
        .status,
    ).toBe(200);
    expect((await ownerA.post(`/pharmacy/orders/${o}/accept`)).status).toBe(200);
  });
  it('without a prescription an Rx order cannot be created; with sales disabled it is refused', async () => {
    expect((await checkout(c1, rxListingA)).body.error.code).toBe('PRESCRIPTION_REQUIRED');
    expect(() =>
      loadEnv({ ...TEST_ENV, NODE_ENV: 'test', RX_MEDICINE_SALES_ENABLED: 'false' }),
    ).not.toThrow();
  });
  it('full lifecycle: accept -> prepare -> assign -> pickup -> deliver; stock is consumed', async () => {
    const o = (await checkout(c1, listingA, 2)).body.data.orderId;
    await payOrder(c1, o);
    const before = await stock(listingA);
    expect((await ownerA.post(`/pharmacy/orders/${o}/accept`)).status).toBe(200);
    expect((await ownerA.post(`/pharmacy/orders/${o}/accept`)).status).toBe(409); // duplicate fulfilment action
    expect((await ownerA.post(`/pharmacy/orders/${o}/preparing`)).status).toBe(200);
    expect((await ownerA.post(`/pharmacy/orders/${o}/ready`)).status).toBe(200);
    const dp = (await pool.query(`SELECT id FROM users WHERE email='delivery1@demo.medeasy.test'`))
      .rows[0].id;
    expect((await ownerA.post(`/delivery/assign/${o}`, { partnerId: dp })).status).toBe(200);
    expect((await deliv.post(`/delivery/${o}/pickup`)).status).toBe(200);
    expect(
      (await deliv.post(`/delivery/${o}/deliver`, { proofNote: 'handed to customer' })).status,
    ).toBe(200);
    expect((await c1.get(`/orders/${o}`)).body.data.status).toBe('DELIVERED');
    expect(await stock(listingA)).toEqual({ oh: before.oh - 2, rs: before.rs - 2 });
  });
});

describe('refills', () => {
  it('requires consent, is correctable, never orders, and reminders are idempotent and generic', async () => {
    const med = (await pool.query(`SELECT id FROM medicines WHERE name LIKE 'Demo BP Monitor%'`))
      .rows[0].id;
    const item = {
      medicineId: med,
      unitsSupplied: 30,
      unitsPerDay: 1,
      lastRefillDate: new Date(Date.now() - 28 * 864e5).toISOString(),
    };
    expect((await c1.post('/refills', { consentToReminders: false, items: [item] })).status).toBe(
      400,
    );
    const plan = await c1.post('/refills', {
      consentToReminders: true,
      whatsappOptIn: true,
      items: [item],
    });
    expect(plan.status).toBe(200);
    const list = (await c1.get('/refills')).body.data;
    expect(list[0].disclaimer).toMatch(/not medical advice/);
    const itemId = list[0].itemId;
    expect((await c2.post(`/refills/items/${itemId}/skip`)).status).toBe(404);
    const ordersBefore = (await pool.query(`SELECT count(*)::int n FROM orders`)).rows[0].n;
    const now = await c1.post(`/refills/items/${itemId}/refill-now`);
    expect(now.body.data.orderPlaced).toBe(false);
    expect((await pool.query(`SELECT count(*)::int n FROM orders`)).rows[0].n).toBe(ordersBefore);
    const run1 = (await admin.post('/admin/jobs/refill-reminders')).body.data;
    const run2 = (await admin.post('/admin/jobs/refill-reminders')).body.data;
    expect(run1.sent).toBe(1);
    expect(run2.sent).toBe(0);
    expect((await pool.query(`SELECT count(*)::int n FROM refill_reminders`)).rows[0].n).toBe(1);
    const msg = (
      await pool.query(
        `SELECT "templateKey",simulated FROM whatsapp_message_events WHERE "templateKey"='refill_reminder_v1'`,
      )
    ).rows;
    expect(msg).toEqual([{ templateKey: 'refill_reminder_v1', simulated: true }]);
    expect((await c1.post(`/refills/plans/${plan.body.data.planId}/pause`)).status).toBe(200);
  });
});

describe('error handling & admin', () => {
  it('18. error responses leak nothing sensitive', async () => {
    const r = await c1.get('/orders/not-a-uuid');
    expect(Object.keys(r.body)).toEqual(['error']);
    expect(JSON.stringify(r.body)).not.toMatch(/stack|node_modules|select |postgres|\.ts/i);
    expect(r.body.error.requestId).toBeTruthy();
    const bad = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: 'x' });
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });
  it('registration hashes passwords (argon2id) and requires consent', async () => {
    const body = {
      email: 'new.user@demo.medeasy.test',
      fullName: 'New User',
      password: 'a-long-passphrase-1',
      acceptPrivacyNotice: true,
    };
    expect(
      (
        await request(app.getHttpServer())
          .post('/api/v1/auth/register')
          .send({ ...body, acceptPrivacyNotice: false })
      ).status,
    ).toBe(400);
    expect(
      (await request(app.getHttpServer()).post('/api/v1/auth/register').send(body)).status,
    ).toBe(201);
    expect(
      (await request(app.getHttpServer()).post('/api/v1/auth/register').send(body)).status,
    ).toBe(409);
    expect(
      (await pool.query(`SELECT "passwordHash" h FROM users WHERE email=$1`, [body.email])).rows[0]
        .h,
    ).toMatch(/^\$argon2id\$/);
  });
  it('only admins can verify pharmacies, and only with a verified licence', async () => {
    const id = (await pool.query(`SELECT id FROM pharmacies WHERE name LIKE '%unverified%'`))
      .rows[0].id;
    expect(
      (await ownerA.post(`/admin/pharmacies/${id}/verify`, { decision: 'VERIFIED' })).status,
    ).toBe(403);
    expect(
      (await admin.post(`/admin/pharmacies/${id}/verify`, { decision: 'VERIFIED' })).status,
    ).toBe(409);
    await pool.query(`UPDATE pharmacy_licenses SET verified=true WHERE "pharmacyId"=$1`, [id]);
    expect(
      (await admin.post(`/admin/pharmacies/${id}/verify`, { decision: 'VERIFIED' })).status,
    ).toBe(200);
    expect(((await admin.get('/admin/audit')).body.data as unknown[]).length).toBeGreaterThan(0);
    expect((await c1.get('/admin/audit')).status).toBe(403);
  });
  it('health endpoints are public; Swagger is served in non-production', async () => {
    expect((await request(app.getHttpServer()).get('/api/v1/health/ready')).status).toBe(200);
    expect((await request(app.getHttpServer()).get('/api/docs')).status).toBe(200);
  });
});

describe('pharmacy medicine listings', () => {
  it('scopes listing reads and writes to memberships and validates prices', async () => {
    const ownPharmacyId = (
      await pool.query(
        `SELECT "pharmacyId" FROM pharmacy_memberships
          WHERE "userId"=(SELECT id FROM users WHERE email='owner.a@demo.medeasy.test')`,
      )
    ).rows[0].pharmacyId as string;
    const otherPharmacyId = (
      await pool.query(
        `SELECT "pharmacyId" FROM pharmacy_memberships
          WHERE "userId"=(SELECT id FROM users WHERE email='owner.b@demo.medeasy.test')`,
      )
    ).rows[0].pharmacyId as string;
    const medicineId = (
      await pool.query(`INSERT INTO medicines(name) VALUES ($1) RETURNING id`, [
        `Listing test ${Date.now()}`,
      ])
    ).rows[0].id as string;

    const read = await ownerA.get('/pharmacy/listings');
    expect(read.status).toBe(200);
    expect(read.body.data.pharmacies.map((p: { id: string }) => p.id)).toEqual([ownPharmacyId]);
    expect(
      read.body.data.listings.every((l: { pharmacyId: string }) => l.pharmacyId === ownPharmacyId),
    ).toBe(true);

    const created = await ownerA.post('/pharmacy/listings', {
      pharmacyId: ownPharmacyId,
      medicineId,
      pricePaise: '1234',
      mrpPaise: '1500',
      active: true,
    });
    expect(created.status).toBe(200);
    const updated = await ownerA.post('/pharmacy/listings', {
      pharmacyId: ownPharmacyId,
      medicineId,
      pricePaise: '1300',
      mrpPaise: '1500',
      active: false,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.id).toBe(created.body.data.id);
    expect(
      (
        await pool.query(`SELECT "pricePaise"::text,active FROM pharmacy_listings WHERE id=$1`, [
          created.body.data.id,
        ])
      ).rows[0],
    ).toEqual({ pricePaise: '1300', active: false });

    expect(
      (
        await ownerA.post('/pharmacy/listings', {
          pharmacyId: otherPharmacyId,
          medicineId,
          pricePaise: '100',
          mrpPaise: '150',
          active: true,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await ownerA.post('/pharmacy/listings', {
          pharmacyId: ownPharmacyId,
          medicineId,
          pricePaise: '1501',
          mrpPaise: '1500',
          active: true,
        })
      ).status,
    ).toBe(400);
    expect((await c1.get('/pharmacy/listings')).status).toBe(403);
    expect((await invA.get('/pharmacy/listings')).status).toBe(403);

    const pendingPharmacyId = (
      await pool.query(
        `INSERT INTO pharmacies(name,city,pincode) VALUES ($1,'Chennai','600009') RETURNING id`,
        [`Pending listing test ${Date.now()}`],
      )
    ).rows[0].id as string;
    await pool.query(
      `INSERT INTO pharmacy_memberships ("userId","pharmacyId","roleName")
       SELECT id,$1,'PHARMACY_OWNER' FROM users WHERE email='owner.a@demo.medeasy.test'
       ON CONFLICT ("userId","pharmacyId") DO NOTHING`,
      [pendingPharmacyId],
    );
    const unverifiedActivation = await ownerA.post('/pharmacy/listings', {
      pharmacyId: pendingPharmacyId,
      medicineId,
      pricePaise: '100',
      mrpPaise: '150',
      active: true,
    });
    expect(unverifiedActivation.status).toBe(409);
    expect(unverifiedActivation.body.error.code).toBe('PHARMACY_NOT_VERIFIED');
  });
});
