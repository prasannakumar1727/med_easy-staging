import {
  assertDemoSeedEnvironment,
  buildSyntheticPrescriptionPdf,
  DEMO_CATEGORIES,
  DEMO_CUSTOMERS,
  DEMO_DELIVERY_PARTNERS,
  DEMO_MEDICINES,
  DEMO_ORDERS,
  DEMO_PHARMACIES,
  DEMO_STAFF,
  demoId,
  DEMO_PASSWORD,
  resolveDemoSeedTarget,
  STAGING_SEED_CONFIRMATION,
} from '../database/demo-seed-data';

describe('isolated demo seed fixtures', () => {
  it('uses the requested synthetic dataset sizes and covers workflow states', () => {
    expect(DEMO_PHARMACIES).toHaveLength(4);
    expect(DEMO_PHARMACIES.filter((pharmacy) => pharmacy.status === 'VERIFIED')).toHaveLength(3);
    expect(DEMO_PHARMACIES.filter((pharmacy) => pharmacy.status === 'PENDING')).toHaveLength(1);
    expect(DEMO_CUSTOMERS).toHaveLength(10);
    expect(DEMO_STAFF.filter((staff) => staff.role === 'PHARMACIST')).toHaveLength(4);
    expect(DEMO_DELIVERY_PARTNERS).toHaveLength(3);
    expect(DEMO_CATEGORIES).toHaveLength(5);
    expect(DEMO_MEDICINES).toHaveLength(50);
    expect(DEMO_MEDICINES.every((medicine) => medicine.name.trim().length > 2)).toBe(true);
    expect(DEMO_MEDICINES.every((medicine) => medicine.genericName.trim().length > 2)).toBe(true);
    expect(DEMO_MEDICINES.some((medicine) => medicine.requiresRx)).toBe(true);
    expect(DEMO_MEDICINES.some((medicine) => medicine.chronic)).toBe(true);
    expect(DEMO_ORDERS).toHaveLength(20);
    for (const status of [
      'PENDING_PAYMENT',
      'ACCEPTED',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'AWAITING_PRESCRIPTION_REVIEW',
    ])
      expect(DEMO_ORDERS.some((order) => order.status === status)).toBe(true);
    expect(DEMO_ORDERS.some((order) => order.paymentStatus === 'PENDING')).toBe(true);
    expect(DEMO_ORDERS.some((order) => order.rx === 'PENDING')).toBe(true);
    expect(DEMO_ORDERS.some((order) => order.rx === 'REJECTED')).toBe(true);
    expect(DEMO_ORDERS.some((order) => order.rx === 'APPROVED')).toBe(true);
  });

  it('derives stable, distinct deterministic ids for fixture rows', () => {
    const first = demoId('users', 'customer-01');
    expect(demoId('users', 'customer-01')).toBe(first);
    expect(demoId('users', 'customer-02')).not.toBe(first);
    expect(first).toMatch(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  });

  it('refuses production, non-demo, missing, or application database targets', () => {
    expect(() =>
      assertDemoSeedEnvironment('production', 'postgres://localhost/medeasy_demo'),
    ).toThrow(/development or test/);
    expect(() => assertDemoSeedEnvironment('development', undefined)).toThrow(/DEMO_DATABASE_URL/);
    expect(() => assertDemoSeedEnvironment('development', 'postgres://localhost/medeasy')).toThrow(
      /end with _demo/,
    );
    expect(() =>
      assertDemoSeedEnvironment(
        'development',
        'postgres://localhost/medeasy_demo',
        'postgres://localhost/medeasy_demo',
      ),
    ).toThrow(/application database/);
    expect(() =>
      assertDemoSeedEnvironment('development', 'https://localhost/medeasy_demo'),
    ).toThrow(/valid PostgreSQL URL/);
    expect(() =>
      assertDemoSeedEnvironment('development', 'postgres://example.org/medeasy_demo'),
    ).toThrow(/database host must be local/);
    expect(() =>
      assertDemoSeedEnvironment('development', 'postgres://postgres/medeasy_demo'),
    ).toThrow(/database host must be local/);
    expect(() =>
      assertDemoSeedEnvironment('development', 'postgres://localhost/medeasy_pilot'),
    ).toThrow(/end with _demo/);
    expect(assertDemoSeedEnvironment('development', 'postgres://localhost/medeasy_demo')).toBe(
      'postgres://localhost/medeasy_demo',
    );
  });

  it('creates a private-document fixture with only synthetic, non-clinical content', () => {
    const pdf = buildSyntheticPrescriptionPdf(1);
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdf.toString('ascii')).toContain('NOT A PRESCRIPTION - NOT FOR CLINICAL USE');
    expect(pdf.toString('ascii')).toContain('Contains no real patient, medicine, dose');
    expect(pdf.toString('ascii')).toContain('startxref');
  });

  it('seeds staging only with an explicit opt-in and private credentials', () => {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: 'staging',
      DATABASE_URL: 'postgres://db.internal/railway',
      ALLOW_STAGING_DEMO_SEED: STAGING_SEED_CONFIRMATION,
      STAGING_DEMO_PASSWORD: 'private-test-value-123',
      STAGING_DEMO_ADMIN_TOTP_SECRET: 'ab'.repeat(20),
    };
    expect(resolveDemoSeedTarget(env).includeDocuments).toBe(false);
    for (const bad of [
      { ALLOW_STAGING_DEMO_SEED: undefined },
      { STAGING_DEMO_PASSWORD: DEMO_PASSWORD },
      { STAGING_DEMO_PASSWORD: 'short' },
      { STAGING_DEMO_ADMIN_TOTP_SECRET: undefined },
      { NODE_ENV: 'production' },
    ])
      expect(() => resolveDemoSeedTarget({ ...env, ...bad })).toThrow();
  });
});
