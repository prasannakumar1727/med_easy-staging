import {
  allocateDeliveryFeeAcrossFulfilments,
  assertFulfilmentTransition,
  canFulfilmentTransition,
  computeDeliveryPayout,
  computePharmacyPayout,
  deriveParentOrderStatus,
} from '@med-easy/shared';

describe('Phase 5 per-fulfilment lifecycle helpers', () => {
  it('enforces valid and invalid fulfilment state transitions', () => {
    expect(canFulfilmentTransition('PENDING', 'AWAITING_PHARMACY')).toBe(true);
    expect(canFulfilmentTransition('AWAITING_PHARMACY', 'ACCEPTED')).toBe(true);
    expect(canFulfilmentTransition('AWAITING_PHARMACY', 'REJECTED')).toBe(true);
    expect(canFulfilmentTransition('REJECTED', 'REASSIGNED')).toBe(true);
    expect(canFulfilmentTransition('REJECTED', 'UNAVAILABLE')).toBe(true);
    expect(canFulfilmentTransition('ACCEPTED', 'PREPARING')).toBe(true);
    expect(canFulfilmentTransition('PREPARING', 'READY_FOR_DISPATCH')).toBe(true);
    expect(canFulfilmentTransition('READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY')).toBe(true);
    expect(canFulfilmentTransition('OUT_FOR_DELIVERY', 'DELIVERED')).toBe(true);

    expect(canFulfilmentTransition('DELIVERED', 'CANCELLED')).toBe(false);
    expect(canFulfilmentTransition('OUT_FOR_DELIVERY', 'CANCELLED')).toBe(false);
    expect(canFulfilmentTransition('REASSIGNED', 'ACCEPTED')).toBe(false);
    expect(() => assertFulfilmentTransition('ACCEPTED', 'ACCEPTED')).toThrow();
  });

  it('derives conservative parent status from child fulfilments', () => {
    // PhA delivered while PhB still awaiting -> parent MUST remain AWAITING_PHARMACY
    expect(deriveParentOrderStatus(['DELIVERED', 'AWAITING_PHARMACY'], 'AWAITING_PHARMACY')).toBe(
      'AWAITING_PHARMACY',
    );
    // PhA delivered while PhB preparing -> parent PREPARING
    expect(deriveParentOrderStatus(['DELIVERED', 'PREPARING'], 'AWAITING_PHARMACY')).toBe(
      'PREPARING',
    );
    // Both delivered -> DELIVERED
    expect(deriveParentOrderStatus(['DELIVERED', 'DELIVERED'], 'OUT_FOR_DELIVERY')).toBe(
      'DELIVERED',
    );
    // Reassigned historical row ignored
    expect(deriveParentOrderStatus(['REASSIGNED', 'ACCEPTED', 'ACCEPTED'], 'AWAITING_PHARMACY')).toBe(
      'ACCEPTED',
    );
    // One delivered + one unavailable -> DELIVERED (customer still sees unavailable item clearly)
    expect(deriveParentOrderStatus(['DELIVERED', 'UNAVAILABLE'], 'OUT_FOR_DELIVERY')).toBe(
      'DELIVERED',
    );
    // All unavailable/rejected -> REJECTED
    expect(deriveParentOrderStatus(['REJECTED', 'UNAVAILABLE'], 'AWAITING_PHARMACY')).toBe(
      'REJECTED',
    );
    // All cancelled -> CANCELLED
    expect(deriveParentOrderStatus(['CANCELLED', 'CANCELLED'], 'ACCEPTED')).toBe('CANCELLED');
  });
});

describe('Phase 5 split-delivery fee allocation policy', () => {
  it('allocates exact parent fee for 1 fulfilment with zero subsidy', () => {
    const res = allocateDeliveryFeeAcrossFulfilments(3000n, 1, 500n);
    expect(res).toEqual([
      { allocatedFeePaise: '3000', subsidyPaise: '0', totalPayoutPaise: '3000' },
    ]);
  });

  it('splits parent fee equally across 2 fulfilments without exceeding parent fee', () => {
    const res = allocateDeliveryFeeAcrossFulfilments(3000n, 2, 0n);
    expect(res).toEqual([
      { allocatedFeePaise: '1500', subsidyPaise: '0', totalPayoutPaise: '1500' },
      { allocatedFeePaise: '1500', subsidyPaise: '0', totalPayoutPaise: '1500' },
    ]);
    const total = res.reduce((s, r) => s + BigInt(r.totalPayoutPaise), 0n);
    expect(total).toBe(3000n);
  });

  it('splits parent fee across 3 fulfilments with exact integer-paise remainder', () => {
    const res = allocateDeliveryFeeAcrossFulfilments(1000n, 3, 0n);
    expect(res).toEqual([
      { allocatedFeePaise: '334', subsidyPaise: '0', totalPayoutPaise: '334' },
      { allocatedFeePaise: '333', subsidyPaise: '0', totalPayoutPaise: '333' },
      { allocatedFeePaise: '333', subsidyPaise: '0', totalPayoutPaise: '333' },
    ]);
    const total = res.reduce((s, r) => s + BigInt(r.allocatedFeePaise), 0n);
    expect(total).toBe(1000n);
  });

  it('keeps explicit split subsidy separate and never deducts 5% pharmacy commission from riders', () => {
    const res = allocateDeliveryFeeAcrossFulfilments(3000n, 2, 500n);
    expect(res[0]).toEqual({
      allocatedFeePaise: '1500',
      subsidyPaise: '500',
      totalPayoutPaise: '2000',
    });
    const riderPay = computeDeliveryPayout(res[0].allocatedFeePaise, 10000n, BigInt(res[0].subsidyPaise));
    expect(riderPay).toBe('2000');

    // Pharmacy 5% deduction applies ONLY to medicine subtotal
    const phPay = computePharmacyPayout(50000n);
    expect(phPay.deductionPaise).toBe('2500');
    expect(phPay.netPayablePaise).toBe('47500');
  });
});
