import { INestApplication } from '@nestjs/common';
import { createSign, generateKeyPairSync } from 'crypto';
import { Pool } from 'pg';
import request from 'supertest';
import { createApp } from '../main';
import { loadEnv } from '../config/env';
import { parseCatalogue } from '../database/catalogue-csv';
import { importCatalogue } from '../database/import-catalogue';
import { Client, resetDb, TEST_ENV } from './helpers';

const HEADER =
  'id,name,price(₹),Is_discontinued,manufacturer_name,type,pack_size_label,short_composition1,short_composition2';
const CSV = [
  HEADER,
  '1,Zzalpha 500 Tablet,20.5,FALSE,"Acme, Ltd",allopathy,strip of 10 tablets,Alphamol (500mg),',
  '2,zzalpha  500 tablet,20.5,FALSE,"Acme, Ltd",allopathy,strip of 10 tablets,Alphamol (500mg),',
  '3,Zzbeta Syrup,99,TRUE,Acme,allopathy,bottle of 100 ml,Betamol (5mg),',
  'x,Broken,abc,FALSE,Acme,allopathy,,,',
].join('\n');

const env = {
  ...TEST_ENV,
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-secret',
  GEOCODER_URL: 'https://geocoder.test/reverse',
} as NodeJS.ProcessEnv;

let app: INestApplication;
let pool: Pool;
let listing: { listingId: string; pharmacyId: string };
let otherPharmacyListing: string;

const anon = () => new Client(app);

beforeAll(async () => {
  pool = await resetDb();
  app = await createApp(loadEnv(env));
  await app.init();
  const rows = (
    await pool.query(
      `SELECT l.id AS "listingId", l."pharmacyId" FROM pharmacy_listings l
         JOIN pharmacies p ON p.id=l."pharmacyId" AND p."verificationStatus"='VERIFIED'
        WHERE l.active AND (SELECT sum(b."quantityOnHand"-b."quantityReserved") FROM inventory_batches b
               WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate">current_date) >= 3
        ORDER BY l.id`,
    )
  ).rows;
  listing = rows[0];
  otherPharmacyListing = rows.find((r) => r.pharmacyId !== listing.pharmacyId)?.listingId;
});
afterAll(async () => {
  jest.restoreAllMocks();
  await app.close();
  await pool.end();
});

describe('catalogue import', () => {
  it('validates, de-duplicates, hides discontinued and preserves existing data', async () => {
    const parsed = parseCatalogue(CSV);
    expect(parsed).toMatchObject({ total: 4, invalid: 1, duplicates: 1, discontinued: 1 });
    const snapshot = () =>
      pool.query(
        `SELECT (SELECT json_agg(m ORDER BY m.id) FROM medicines m WHERE source IS NULL) AS m,
                (SELECT json_agg(l ORDER BY l.id) FROM pharmacy_listings l) AS l,
                (SELECT json_agg(b ORDER BY b.id) FROM inventory_batches b) AS b`,
      );
    const before = (await snapshot()).rows[0];
    expect((await importCatalogue(pool, parsed.records)).written).toBe(2);
    expect((await importCatalogue(pool, parsed.records)).written).toBe(0);
    expect((await snapshot()).rows[0]).toEqual(before);

    const found = await anon().get('/catalogue/search?q=zz');
    expect(found.body.data.items).toEqual([
      expect.objectContaining({
        name: 'Zzalpha 500 Tablet',
        requiresRx: true,
        rxUnverified: true,
        referencePricePaise: '2050',
        fromPricePaise: null,
        availablePharmacyCount: 0,
        imagePath: null,
      }),
    ]);
  });

  it('lists stocked medicines first and still finds them by name', async () => {
    const r = await anon().get('/catalogue/search?pageSize=50');
    expect(r.body.data.items[0].availablePharmacyCount).toBeGreaterThan(0);
    const name = r.body.data.items[0].name as string;
    const again = await anon().get(`/catalogue/search?q=${encodeURIComponent(name)}`);
    expect(again.body.data.items.map((i: { name: string }) => i.name)).toContain(name);
  });
});

describe('guest cart and registration', () => {
  it('prices a guest cart without an account, but blocks the saved cart and checkout', async () => {
    const guest = anon();
    const priced = await guest.post('/catalogue/guest-cart', {
      items: [{ listingId: listing.listingId, quantity: 2 }],
    });
    expect(priced.status).toBe(200);
    expect(priced.body.data.items[0]).toMatchObject({ quantity: 2, availableForSale: true });
    for (const path of ['/cart/merge', '/orders/checkout'])
      expect((await guest.post(path, { items: [] })).status).toBe(401);
  });

  it('registers, signs in, merges the cart once and saves the profile', async () => {
    const body = {
      email: 'New.Person@example.com',
      fullName: 'New Person',
      password: 'a-long-password-1',
      acceptPrivacyNotice: true,
    };
    expect((await anon().post('/auth/register', body)).status).toBe(201);
    expect((await anon().post('/auth/register', body)).status).toBe(409);
    const c = anon();
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: body.email, password: body.password });
    expect(login.body.data.roles).toEqual(['CUSTOMER']);
    c.cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    c.csrf = login.body.data.csrfToken;

    const items = [{ listingId: listing.listingId, quantity: 2 }];
    if (otherPharmacyListing) items.push({ listingId: otherPharmacyListing, quantity: 1 });
    const merged = await c.post('/cart/merge', { items });
    expect(merged.body.data.merged).toBe(1);
    await c.post('/cart/merge', { items: [{ listingId: listing.listingId, quantity: 1 }] });
    expect((await c.get('/cart')).body.data.items).toEqual([
      expect.objectContaining({ listingId: listing.listingId, quantity: 2 }),
    ]);

    expect(
      (await c.put('/account/profile', { fullName: 'Renamed', phone: '9876501234' })).status,
    ).toBe(200);
    expect((await c.get('/account/profile')).body.data).toMatchObject({
      email: 'new.person@example.com',
      fullName: 'Renamed',
      googleLinked: false,
    });
  });
});

describe('location', () => {
  it('returns a PIN and serving pharmacies, and rejects positions outside India', async () => {
    const pin = (
      await pool.query(
        `SELECT "servicePincodes"[1] AS pin FROM pharmacies WHERE "verificationStatus"='VERIFIED' LIMIT 1`,
      )
    ).rows[0].pin;
    const spy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ address: { postcode: pin, city: 'Testville' } })),
    );
    const r = await anon().post('/location/resolve', { latitude: 13.08271, longitude: 80.27079 });
    expect(r.body.data).toMatchObject({ pincode: pin, city: 'Testville' });
    expect(r.body.data.pharmacies[0].delivers).toBe(true);
    expect(String(spy.mock.calls[0][0])).toContain('lat=13.083');
    expect(
      (await anon().post('/location/resolve', { latitude: 51.5, longitude: -0.1 })).status,
    ).toBe(400);
    spy.mockRestore();
  });
});

describe('Google sign-in', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] };
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

  async function signIn(email: string, sub: string, query = '', claims: object = {}) {
    const start = await request(app.getHttpServer()).get(`/api/v1/auth/google/start${query}`);
    expect(start.status).toBe(302);
    const cookie = (start.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    const url = new URL(start.headers.location);
    const head = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({
      iss: 'https://accounts.google.com',
      aud: 'test-client',
      exp: Math.floor(Date.now() / 1000) + 300,
      nonce: url.searchParams.get('nonce'),
      email,
      email_verified: true,
      name: 'Goo Gle',
      sub,
      ...claims,
    })}`;
    const token = `${head}.${createSign('RSA-SHA256').update(head).sign(privateKey, 'base64url')}`;
    const spy = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async (u) =>
        new Response(JSON.stringify(String(u).includes('token') ? { id_token: token } : jwks)),
      );
    const res = await request(app.getHttpServer())
      .get(`/api/v1/auth/google/callback?code=c&state=${url.searchParams.get('state')}`)
      .set('Cookie', cookie);
    spy.mockRestore();
    const session = String(res.headers['set-cookie']).includes('me_session=');
    return { location: res.headers.location as string, session };
  }

  it('creates a customer only with consent, and honours a safe return path', async () => {
    expect(await signIn('g@example.com', 'g-1')).toEqual({
      location: 'http://localhost:3000/register?oauth=consent',
      session: false,
    });
    expect(await signIn('g@example.com', 'g-1', '?consent=1&next=/cart')).toEqual({
      location: 'http://localhost:3000/cart',
      session: true,
    });
    expect((await signIn('g@example.com', 'g-1', '?next=//evil.example')).location).toBe(
      'http://localhost:3000/',
    );
  });

  it('never takes over password or staff accounts', async () => {
    for (const email of ['customer1@demo.medeasy.test', 'admin@demo.medeasy.test'])
      expect(await signIn(email, `x-${email}`, '?consent=1')).toEqual({
        location: 'http://localhost:3000/login?oauth=password_first',
        session: false,
      });
  });

  it('rejects unverified email, wrong audience, and a forged state', async () => {
    for (const claims of [{ email_verified: false }, { aud: 'someone-else' }, { nonce: 'no' }])
      expect((await signIn('h@example.com', 'h-1', '?consent=1', claims)).session).toBe(false);
    const forged = await request(app.getHttpServer()).get(
      '/api/v1/auth/google/callback?code=c&state=forged',
    );
    expect(forged.headers.location).toContain('oauth=failed');
  });
});
