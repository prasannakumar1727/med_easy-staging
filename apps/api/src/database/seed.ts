import * as argon2 from 'argon2';
import { Pool } from 'pg';
import { PERMISSIONS, ROLE_PERMISSIONS, ROLES } from '@med-easy/shared';
import { migrate } from './migrate';

export const DEV_PASSWORD = 'DevPassw0rd!x'; // development/test only; seed refuses to run in staging/production
export const DEV_ADMIN_TOTP_SECRET = '3132333435363738393031323334353637383930'; // hex; dev only
const FICTIONAL = (
  email: string,
  name: string,
  role: string,
  extra: Record<string, unknown> = {},
) => ({ email, name, role, ...extra });

export async function seed(pool: Pool) {
  if (['production', 'staging'].includes(process.env.NODE_ENV ?? ''))
    throw new Error('Refusing to seed demo data outside development/test');
  await migrate(pool);
  const hash = await argon2.hash(DEV_PASSWORD, { type: argon2.argon2id });
  for (const r of ROLES)
    await pool.query('INSERT INTO roles(name) VALUES ($1) ON CONFLICT DO NOTHING', [r]);
  for (const p of PERMISSIONS)
    await pool.query('INSERT INTO permissions(name) VALUES ($1) ON CONFLICT DO NOTHING', [p]);
  for (const r of ROLES)
    for (const p of ROLE_PERMISSIONS[r])
      await pool.query(
        `INSERT INTO role_permissions("roleId","permissionId") SELECT r.id,p.id FROM roles r, permissions p WHERE r.name=$1 AND p.name=$2 ON CONFLICT DO NOTHING`,
        [r, p],
      );

  const ph = async (name: string, pin: string, verified: boolean, phone: string) => {
    const e = await pool.query(`SELECT id FROM pharmacies WHERE name=$1`, [name]);
    if (e.rows[0]) return e.rows[0].id as string;
    const r = await pool.query(
      `INSERT INTO pharmacies(name,city,pincode,"servicePincodes","verificationStatus","ownerPhone","whatsappEnabled") VALUES ($1,'Chennai',$2,ARRAY[$2,'600001','600002'],$3,$4,true) RETURNING id`,
      [name, pin, verified ? 'VERIFIED' : 'PENDING', phone],
    );
    await pool.query(
      `INSERT INTO pharmacy_licenses("pharmacyId","licenseNumber",verified) VALUES ($1,$2,$3)`,
      [r.rows[0].id, `FICTIONAL-LIC-${name.length}`, verified],
    );
    return r.rows[0].id as string;
  };
  const A = await ph('Demo Pharmacy A (fictional)', '600001', true, '+910000000001');
  const B = await ph('Demo Pharmacy B (fictional)', '600003', true, '+910000000002');
  await ph('Demo Pharmacy C (unverified, fictional)', '600004', false, '+910000000003');

  const users = [
    FICTIONAL('customer1@demo.medeasy.test', 'Demo Customer One', 'CUSTOMER', {
      phone: '+910000000101',
    }),
    FICTIONAL('customer2@demo.medeasy.test', 'Demo Customer Two', 'CUSTOMER'),
    FICTIONAL('owner.a@demo.medeasy.test', 'Owner A', 'PHARMACY_OWNER', { pharmacy: A }),
    FICTIONAL('owner.b@demo.medeasy.test', 'Owner B', 'PHARMACY_OWNER', { pharmacy: B }),
    FICTIONAL('pharmacist.a@demo.medeasy.test', 'Pharmacist A', 'PHARMACIST', {
      pharmacy: A,
      cred: true,
    }),
    FICTIONAL('inventory.a@demo.medeasy.test', 'Inventory A', 'INVENTORY_STAFF', { pharmacy: A }),
    FICTIONAL('delivery1@demo.medeasy.test', 'Delivery One', 'DELIVERY_PARTNER'),
    FICTIONAL('admin@demo.medeasy.test', 'Demo Admin', 'PLATFORM_ADMIN', { mfa: true }),
  ];
  for (const u of users) {
    const r = await pool.query(
      `INSERT INTO users(email,phone,"fullName","passwordHash","mfaEnabled","mfaSecret") VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (email) DO UPDATE SET "passwordHash"=EXCLUDED."passwordHash","failedLogins"=0,"lockedUntil"=NULL RETURNING id`,
      [
        u.email,
        (u as { phone?: string }).phone ?? null,
        u.name,
        hash,
        !!(u as { mfa?: boolean }).mfa,
        (u as { mfa?: boolean }).mfa ? DEV_ADMIN_TOTP_SECRET : null,
      ],
    );
    const id = r.rows[0].id;
    await pool.query(
      `INSERT INTO user_role_assignments("userId","roleId") SELECT $1,id FROM roles WHERE name=$2 ON CONFLICT DO NOTHING`,
      [id, u.role],
    );
    const pharmacy = (u as { pharmacy?: string }).pharmacy;
    if (pharmacy)
      await pool.query(
        `INSERT INTO pharmacy_memberships("userId","pharmacyId","roleName") VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [id, pharmacy, u.role],
      );
    if ((u as { cred?: boolean }).cred)
      await pool.query(
        `INSERT INTO pharmacist_credentials("userId","registrationNumber",verified,"verifiedAt") VALUES ($1,'FICTIONAL-REG-001',true,now()) ON CONFLICT DO NOTHING`,
        [id],
      );
    if (u.role === 'CUSTOMER')
      await pool.query(
        `INSERT INTO addresses("userId",line1,city,pincode) SELECT $1,'1 Demo Street','Chennai','600001' WHERE NOT EXISTS (SELECT 1 FROM addresses WHERE "userId"=$1)`,
        [id],
      );
  }
  await pool.query(
    `INSERT INTO medicine_categories(name) VALUES ('Blood pressure support'),('Diabetes care'),('Wellness') ON CONFLICT DO NOTHING`,
  );
  const meds: [string, string, boolean, boolean][] = [
    ['Demo BP Monitor Strips (fictional)', 'device consumable', false, true],
    ['Demo Glucose Test Strips 50s (fictional)', 'device consumable', false, true],
    ['Demo Vitamin C 500mg (fictional)', 'ascorbic acid', false, false],
    ['Demo Rx Tablet 10mg (fictional)', 'illustrative only', true, false],
  ];
  for (const [name, gen, rx, chronic] of meds) {
    const e = await pool.query(`SELECT id FROM medicines WHERE name=$1`, [name]);
    const mid =
      e.rows[0]?.id ??
      (
        await pool.query(
          `INSERT INTO medicines(name,"genericName","requiresRx","isChronicEligible","packSize") VALUES ($1,$2,$3,$4,'10 units') RETURNING id`,
          [name, gen, rx, chronic],
        )
      ).rows[0].id;
    for (const [pid, price] of [
      [A, 10000],
      [B, 11000],
    ] as const) {
      const l = await pool.query(
        `INSERT INTO pharmacy_listings("pharmacyId","medicineId","pricePaise","mrpPaise") VALUES ($1,$2,$3,$4) ON CONFLICT ("pharmacyId","medicineId") DO UPDATE SET "pricePaise"=EXCLUDED."pricePaise" RETURNING id`,
        [pid, mid, price, price + 1000],
      );
      const exp = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
      for (const [bn, d, q] of [
        ['DEMO-B1', 90, 20],
        ['DEMO-B2', 400, 50],
      ] as const)
        await pool.query(
          `INSERT INTO inventory_batches("pharmacyId","listingId","batchNumber","expiryDate","quantityOnHand") VALUES ($1,$2,$3,$4,$5) ON CONFLICT ("listingId","batchNumber") DO NOTHING`,
          [pid, l.rows[0].id, bn, exp(d), q],
        );
    }
  }
}
if (require.main === module) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  seed(pool)
    .then(() => {
      console.log('Seeded development fixture; credentials are not printed to logs.');
      return pool.end();
    })
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
}
