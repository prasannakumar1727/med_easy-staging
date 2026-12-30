import {
  allocateFefo,
  assertTransition,
  buildUpiIntentLink,
  canPharmacyAccept,
  estimateRunOut,
  formatINR,
  hasPermission,
  isValidUpiVpa,
  lineTotal,
  reminderAt,
  istDateLabel,
} from '@med-easy/shared';

const d = (days: number) => new Date(Date.UTC(2026, 0, 1) + days * 864e5);
const now = d(0);
describe('money', () => {
  it('uses integer paise', () => {
    expect(lineTotal(12345n, 3)).toBe(37035n);
    expect(formatINR(37035n)).toBe('₹370.35');
  });
  it('rejects bad quantity', () => {
    expect(() => lineTotal(1n, 0)).toThrow();
    expect(() => lineTotal(1n, 1.5)).toThrow();
  });
});
describe('FEFO allocation', () => {
  const b = (id: string, exp: number, on: number, res = 0, recalled = false) => ({
    id,
    expiryDate: d(exp),
    quantityOnHand: on,
    quantityReserved: res,
    recalled,
  });
  it('takes earliest expiry first and spans batches', () => {
    expect(allocateFefo([b('late', 300, 10), b('early', 30, 4)], 6, now)).toEqual([
      { batchId: 'early', quantity: 4 },
      { batchId: 'late', quantity: 2 },
    ]);
  });
  it('skips expired, recalled and reserved stock', () => {
    expect(
      allocateFefo([b('exp', -1, 10), b('rec', 50, 10, 0, true), b('res', 50, 5, 5)], 1, now),
    ).toBeNull();
  });
  it('returns null when insufficient', () => {
    expect(allocateFefo([b('a', 10, 2)], 3, now)).toBeNull();
  });
});
describe('order state machine', () => {
  it('allows the happy path', () => {
    assertTransition('PENDING_PAYMENT', 'AWAITING_PHARMACY');
    assertTransition('ACCEPTED', 'PREPARING');
  });
  it('forbids skipping and leaving terminal states', () => {
    expect(() => assertTransition('PENDING_PAYMENT', 'DELIVERED')).toThrow();
    expect(() => assertTransition('DELIVERED', 'CANCELLED')).toThrow();
    expect(() => assertTransition('AWAITING_PHARMACY', 'OUT_FOR_DELIVERY')).toThrow();
  });
  it('blocks acceptance without payment / rx approval / verification', () => {
    const ok = {
      payment: 'PAID' as const,
      rxRequired: false,
      rxApproved: false,
      pharmacyVerified: true,
    };
    expect(canPharmacyAccept(ok)).toBe(true);
    expect(canPharmacyAccept({ ...ok, payment: 'FAILED' })).toBe(false);
    expect(canPharmacyAccept({ ...ok, payment: 'PENDING' })).toBe(false);
    expect(canPharmacyAccept({ ...ok, payment: 'PENDING', paymentMethod: 'UPI' })).toBe(false);
    expect(canPharmacyAccept({ ...ok, payment: 'PENDING', paymentMethod: 'COD' })).toBe(true);
    expect(canPharmacyAccept({ ...ok, payment: 'FAILED', paymentMethod: 'COD' })).toBe(false);
    expect(canPharmacyAccept({ ...ok, rxRequired: true })).toBe(false);
    expect(canPharmacyAccept({ ...ok, rxRequired: true, payment: 'PENDING', paymentMethod: 'COD' })).toBe(false);
    expect(canPharmacyAccept({ ...ok, rxRequired: true, rxApproved: true, payment: 'PENDING', paymentMethod: 'COD' })).toBe(true);
    expect(canPharmacyAccept({ ...ok, pharmacyVerified: false })).toBe(false);
  });
});
describe('UPI VPA validation & intent links', () => {
  it('rejects incomplete UPI identifiers without @handle and never guesses', () => {
    expect(isValidUpiVpa('illgivedirtoag')).toBe(false);
    expect(isValidUpiVpa('')).toBe(false);
    expect(isValidUpiVpa('@okaxis')).toBe(false);
    expect(isValidUpiVpa('user@')).toBe(false);
    expect(
      buildUpiIntentLink({
        vpa: 'illgivedirtoag',
        payeeName: 'Med Easy',
        amountPaise: 25000n,
        orderRef: 'ORD12345',
      }),
    ).toBeNull();
  });
  it('builds a valid upi://pay link from server paise when given a complete VPA', () => {
    expect(isValidUpiVpa('merchant.name@okaxis')).toBe(true);
    const link = buildUpiIntentLink({
      vpa: 'merchant.name@okaxis',
      payeeName: 'Med Easy',
      amountPaise: 12350n,
      orderRef: 'ABCD1234',
      transactionRef: 'mockpay_1234',
    });
    expect(link).toContain('upi://pay?');
    expect(link).toContain('pa=merchant.name%40okaxis');
    expect(link).toContain('am=123.50');
    expect(link).toContain('cu=INR');
    expect(link).toContain('tr=mockpay_1234');
  });
});
describe('permissions', () => {
  it('pharmacy owners and pharmacists can review prescriptions; inventory staff, admins, and delivery partners cannot', () => {
    expect(hasPermission(['INVENTORY_STAFF'], 'prescription.review')).toBe(false);
    expect(hasPermission(['PHARMACY_OWNER'], 'prescription.review')).toBe(true);
    expect(hasPermission(['PHARMACY_OWNER'], 'prescription.read.pharmacy')).toBe(true);
    expect(hasPermission(['PHARMACY_OWNER'], 'inventory.adjust')).toBe(true);
    expect(hasPermission(['PLATFORM_ADMIN'], 'prescription.review')).toBe(false);
    expect(hasPermission(['PHARMACIST'], 'prescription.review')).toBe(true);
    expect(hasPermission(['DELIVERY_PARTNER'], 'prescription.read.pharmacy')).toBe(false);
  });
});
describe('refill estimates (convenience only)', () => {
  it('computes run-out and a reminder 3 days earlier at 10:00 IST', () => {
    const run = estimateRunOut({
      lastRefillAt: new Date('2026-03-01T00:00:00Z'),
      unitsSupplied: 30,
      unitsPerDay: 1,
    });
    expect(run.toISOString()).toBe('2026-03-31T00:00:00.000Z');
    expect(reminderAt(run).toISOString()).toBe('2026-03-28T04:30:00.000Z'); // 10:00 IST = 04:30 UTC
    expect(istDateLabel(reminderAt(run))).toBe('2026-03-28');
  });
  it('honours user correction and rejects invalid inputs', () => {
    const base = {
      lastRefillAt: new Date('2026-03-01T00:00:00Z'),
      unitsSupplied: 30,
      unitsPerDay: 1,
    };
    expect(estimateRunOut({ ...base, userAdjustmentDays: -5 }).toISOString()).toBe(
      '2026-03-26T00:00:00.000Z',
    );
    expect(() => estimateRunOut({ ...base, unitsPerDay: 0 })).toThrow();
  });
});
