import {
  allocateMultiPharmacyOrder,
  computeDeliveryPayout,
  computePharmacyPayout,
  maskUpiVpa,
  type CandidatePharmacyListing,
} from '@med-easy/shared';

describe('Phase 4 — Pharmacy 5% deduction & Delivery Partner payout', () => {
  it('computes exact 95% payout on medicine subtotal ONLY (excludes ₹40 delivery charge)', () => {
    const medA = 20000n; // ₹200
    const medB = 30000n; // ₹300
    const medC = 50000n; // ₹500
    const deliveryFee = 4000n; // ₹40
    const subtotal = medA + medB + medC; // ₹1,000
    const customerTotal = subtotal + deliveryFee; // ₹1,040

    const payout = computePharmacyPayout(subtotal);
    expect(customerTotal).toBe(104000n);
    expect(payout.medicineSubtotalPaise).toBe('100000');
    expect(payout.commissionBps).toBe(500);
    expect(payout.deductionPaise).toBe('5000'); // ₹50.00 (NOT ₹52.00!)
    expect(payout.netPayablePaise).toBe('95000'); // ₹950.00 (NOT ₹988.00!)
  });

  it('gives each pharmacy in a split order its own 95% share', () => {
    const phA = computePharmacyPayout(50000n); // ₹500
    const phB = computePharmacyPayout(50000n); // ₹500
    expect(BigInt(phA.netPayablePaise)).toBe(47500n);
    expect(BigInt(phB.netPayablePaise)).toBe(47500n);
    expect(BigInt(phA.deductionPaise) + BigInt(phB.deductionPaise)).toBe(5000n);
  });

  it('does NOT deduct 5% from delivery partner earnings', () => {
    expect(computeDeliveryPayout(4000n)).toBe('4000'); // full ₹40.00
    expect(computeDeliveryPayout(3000n)).toBe('3000'); // full ₹30.00
  });

  it('masks payout UPI VPAs safely without exposing full local identifier', () => {
    expect(maskUpiVpa('jai.thriller18@okicici')).toBe('ja***18@okicici');
    expect(maskUpiVpa('ab@ybl')).toBe('a*@ybl');
    expect(maskUpiVpa('illgivedirtoag')).toBeNull();
  });
});

describe('Phase 4 — Multi-pharmacy intelligent allocation', () => {
  const mk = (
    pharmacyId: string,
    medicineId: string,
    pricePaise: string,
    available: number,
    servicePincodes: string[] = ['600001'],
  ): CandidatePharmacyListing => ({
    pharmacyId,
    pharmacyName: `Pharmacy ${pharmacyId}`,
    city: 'Chennai',
    pincode: '600001',
    servicePincodes,
    listingId: `${pharmacyId}-${medicineId}`,
    medicineId,
    pricePaise,
    available,
    requiresRx: false,
  });

  const requested = [
    { medicineId: 'A', name: 'Medicine A', quantity: 1 },
    { medicineId: 'B', name: 'Medicine B', quantity: 1 },
    { medicineId: 'C', name: 'Medicine C', quantity: 1 },
  ];

  it('splits 3 medicines across Pharmacy A (A+B) and Pharmacy B/C (C) with minimum splits', () => {
    const plan = allocateMultiPharmacyOrder(
      requested,
      [
        mk('pA', 'A', '20000', 5),
        mk('pA', 'B', '30000', 5),
        mk('pB', 'C', '50000', 5),
        mk('pC', 'A', '25000', 5),
        mk('pC', 'C', '55000', 5),
      ],
      '600001',
    );
    expect(plan.unavailableItems).toHaveLength(0);
    expect(plan.splitCount).toBe(2);
    expect(plan.allocations[0].pharmacyId).toBe('pA');
    expect(plan.allocations[0].items.map((i) => i.medicineId).sort()).toEqual(['A', 'B']);
    expect(plan.allocations[1].pharmacyId).toBe('pB');
    expect(plan.allocations[1].items.map((i) => i.medicineId)).toEqual(['C']);
    expect(plan.medicineSubtotalPaise).toBe('100000');
  });

  it('prefers a single pharmacy covering all 3 items over splitting', () => {
    const plan = allocateMultiPharmacyOrder(
      requested,
      [
        mk('pA', 'A', '10000', 5),
        mk('pB', 'B', '10000', 5),
        mk('pC', 'A', '12000', 5),
        mk('pC', 'B', '12000', 5),
        mk('pC', 'C', '12000', 5),
      ],
      '600001',
    );
    expect(plan.splitCount).toBe(1);
    expect(plan.allocations[0].pharmacyId).toBe('pC');
    expect(plan.unavailableItems).toHaveLength(0);
  });

  it('reports unavailable items explicitly instead of silently dropping them', () => {
    const plan = allocateMultiPharmacyOrder(
      requested,
      [
        mk('pA', 'A', '20000', 5),
        mk('pA', 'B', '30000', 0), // out of stock!
        mk('pB', 'C', '50000', 5, ['999999']), // does NOT serve 600001!
      ],
      '600001',
    );
    expect(plan.allocations).toHaveLength(1);
    expect(plan.allocations[0].items.map((i) => i.medicineId)).toEqual(['A']);
    expect(plan.unavailableItems.map((i) => i.medicineId).sort()).toEqual(['B', 'C']);
  });
});
