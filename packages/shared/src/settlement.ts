import { isValidUpiVpa } from './order-state';

/** Pharmacy commission policy: 5.00% (500 bps) deducted strictly from medicine subtotal (never delivery fee). */
export const PHARMACY_COMMISSION_BPS = 500n;
const BPS_DENOM = 10000n;

/**
 * Default configurable delivery partner compensation policy:
 * Delivery partners earn 100% of the customer delivery charge per completed delivery stop.
 * No 5% pharmacy commission is deducted from delivery partner earnings.
 */
export const DEFAULT_DELIVERY_SHARE_BPS = 10000n;

export interface PharmacyPayoutBreakdown {
  medicineSubtotalPaise: string;
  commissionBps: number;
  deductionPaise: string;
  netPayablePaise: string;
}

/** Exact integer-paise half-up calculation for pharmacy settlement (95% of medicine subtotal). */
export function computePharmacyPayout(
  medicineSubtotalPaise: bigint | string | number,
  commissionBps: bigint = PHARMACY_COMMISSION_BPS,
): PharmacyPayoutBreakdown {
  const subtotal = BigInt(medicineSubtotalPaise);
  if (subtotal < 0n) throw new Error('Medicine subtotal cannot be negative');
  if (commissionBps < 0n || commissionBps > BPS_DENOM)
    throw new Error('Commission bps must be between 0 and 10000');
  const deduction = (subtotal * commissionBps + BPS_DENOM / 2n) / BPS_DENOM;
  const net = subtotal - deduction;
  return {
    medicineSubtotalPaise: subtotal.toString(),
    commissionBps: Number(commissionBps),
    deductionPaise: deduction.toString(),
    netPayablePaise: net.toString(),
  };
}

/** Exact integer-paise delivery partner payout (strictly separate from pharmacy 5% deduction). */
export function computeDeliveryPayout(
  deliveryFeePaise: bigint | string | number,
  shareBps: bigint = DEFAULT_DELIVERY_SHARE_BPS,
  fixedBonusPaise: bigint = 0n,
): string {
  const fee = BigInt(deliveryFeePaise);
  if (fee < 0n) throw new Error('Delivery fee cannot be negative');
  if (shareBps < 0n || shareBps > BPS_DENOM)
    throw new Error('Delivery share bps must be between 0 and 10000');
  const share = (fee * shareBps + BPS_DENOM / 2n) / BPS_DENOM;
  return (share + fixedBonusPaise).toString();
}

export interface DeliveryFeeSplit {
  allocatedFeePaise: string;
  subsidyPaise: string;
  totalPayoutPaise: string;
}

/**
 * Splits a single parent order delivery fee across `fulfilmentCount` child fulfilments.
 * Guarantees SUM(allocatedFeePaise) === parentDeliveryFeePaise EXACTLY (remainder goes to the
 * earliest fulfilments). Optional per-fulfilment platform subsidy is kept explicitly separate.
 * Total rider compensation never exceeds the parent fee unless subsidy is explicitly > 0.
 */
export function allocateDeliveryFeeAcrossFulfilments(
  parentDeliveryFeePaise: bigint | string | number,
  fulfilmentCount: number,
  perSplitSubsidyPaise: bigint | string | number = 0n,
): DeliveryFeeSplit[] {
  if (!Number.isInteger(fulfilmentCount) || fulfilmentCount < 1) {
    throw new Error('fulfilmentCount must be a positive integer');
  }
  const totalFee = BigInt(parentDeliveryFeePaise);
  if (totalFee < 0n) throw new Error('Delivery fee cannot be negative');
  const subsidy = fulfilmentCount > 1 ? BigInt(perSplitSubsidyPaise) : 0n;
  if (subsidy < 0n) throw new Error('Delivery subsidy cannot be negative');

  const count = BigInt(fulfilmentCount);
  const base = totalFee / count;
  const remainder = totalFee % count;

  const splits: DeliveryFeeSplit[] = [];
  for (let i = 0; i < fulfilmentCount; i++) {
    const share = base + (BigInt(i) < remainder ? 1n : 0n);
    splits.push({
      allocatedFeePaise: share.toString(),
      subsidyPaise: subsidy.toString(),
      totalPayoutPaise: (share + subsidy).toString(),
    });
  }
  return splits;
}

/** Masks a UPI VPA for safe UI display while preserving the handle (e.g. ja***18@okicici). */
export function maskUpiVpa(vpa: string | null | undefined): string | null {
  if (!vpa || !isValidUpiVpa(vpa)) return null;
  const [local, handle] = vpa.trim().split('@');
  if (local.length <= 2) return `${local[0]}*@${handle}`;
  if (local.length <= 4) return `${local[0]}***${local[local.length - 1]}@${handle}`;
  return `${local.slice(0, 2)}***${local.slice(-2)}@${handle}`;
}

export interface RequestedMedicineItem {
  medicineId: string;
  name: string;
  quantity: number;
}

export interface CandidatePharmacyListing {
  pharmacyId: string;
  pharmacyName: string;
  city: string;
  pincode: string;
  servicePincodes: string[];
  listingId: string;
  medicineId: string;
  pricePaise: string;
  available: number;
  requiresRx: boolean;
}

export interface AllocatedItem {
  listingId: string;
  medicineId: string;
  name: string;
  quantity: number;
  unitPricePaise: string;
  totalPaise: string;
  requiresRx: boolean;
}

export interface PharmacyAllocation {
  pharmacyId: string;
  pharmacyName: string;
  city: string;
  pincode: string;
  subtotalPaise: string;
  items: AllocatedItem[];
}

export interface UnavailableItem {
  medicineId: string;
  name: string;
  requestedQuantity: number;
  reason: string;
}

export interface AllocationPlan {
  allocations: PharmacyAllocation[];
  unavailableItems: UnavailableItem[];
  splitCount: number;
  medicineSubtotalPaise: string;
}

/**
 * Intelligent greedy minimum-split multi-pharmacy allocator.
 * 1. Restricts candidates to pharmacies serving `customerPincode` with enough live stock.
 * 2. Prefers a SINGLE pharmacy that can fulfil the entire cart (lowest total cost tie-break).
 * 3. Otherwise greedily picks the pharmacy covering the most remaining items (lowest allocated cost tie-break).
 * 4. Never silently drops items — unavailable items are returned explicitly.
 */
export function allocateMultiPharmacyOrder(
  requested: RequestedMedicineItem[],
  candidates: CandidatePharmacyListing[],
  customerPincode: string,
): AllocationPlan {
  const byPharmacy = new Map<
    string,
    {
      pharmacyId: string;
      pharmacyName: string;
      city: string;
      pincode: string;
      listings: Map<string, CandidatePharmacyListing>;
    }
  >();

  for (const c of candidates) {
    if (!c.servicePincodes.includes(customerPincode)) continue;
    let entry = byPharmacy.get(c.pharmacyId);
    if (!entry) {
      entry = {
        pharmacyId: c.pharmacyId,
        pharmacyName: c.pharmacyName,
        city: c.city,
        pincode: c.pincode,
        listings: new Map(),
      };
      byPharmacy.set(c.pharmacyId, entry);
    }
    const prev = entry.listings.get(c.medicineId);
    if (!prev || BigInt(c.pricePaise) < BigInt(prev.pricePaise)) {
      entry.listings.set(c.medicineId, c);
    }
  }

  const remaining = new Map<string, RequestedMedicineItem>();
  for (const item of requested) {
    if (item.quantity <= 0) continue;
    remaining.set(item.medicineId, item);
  }

  const allocations: PharmacyAllocation[] = [];
  const usedPharmacies = new Set<string>();

  const buildChoice = (
    ph: {
      pharmacyId: string;
      pharmacyName: string;
      city: string;
      pincode: string;
      listings: Map<string, CandidatePharmacyListing>;
    },
    target: Map<string, RequestedMedicineItem>,
  ) => {
    const items: AllocatedItem[] = [];
    let subtotal = 0n;
    for (const req of target.values()) {
      const l = ph.listings.get(req.medicineId);
      if (l && l.available >= req.quantity) {
        const line = BigInt(l.pricePaise) * BigInt(req.quantity);
        subtotal += line;
        items.push({
          listingId: l.listingId,
          medicineId: req.medicineId,
          name: req.name,
          quantity: req.quantity,
          unitPricePaise: l.pricePaise,
          totalPaise: line.toString(),
          requiresRx: l.requiresRx,
        });
      }
    }
    return { ph, items, subtotal };
  };

  while (remaining.size > 0) {
    let best: ReturnType<typeof buildChoice> | null = null;
    for (const ph of byPharmacy.values()) {
      if (usedPharmacies.has(ph.pharmacyId)) continue;
      const choice = buildChoice(ph, remaining);
      if (choice.items.length === 0) continue;
      if (
        !best ||
        choice.items.length > best.items.length ||
        (choice.items.length === best.items.length && choice.subtotal < best.subtotal) ||
        (choice.items.length === best.items.length &&
          choice.subtotal === best.subtotal &&
          choice.ph.pharmacyId < best.ph.pharmacyId)
      ) {
        best = choice;
      }
    }
    if (!best) break;
    usedPharmacies.add(best.ph.pharmacyId);
    for (const it of best.items) remaining.delete(it.medicineId);
    allocations.push({
      pharmacyId: best.ph.pharmacyId,
      pharmacyName: best.ph.pharmacyName,
      city: best.ph.city,
      pincode: best.ph.pincode,
      subtotalPaise: best.subtotal.toString(),
      items: best.items,
    });
  }

  const unavailableItems: UnavailableItem[] = Array.from(remaining.values()).map((r) => ({
    medicineId: r.medicineId,
    name: r.name,
    requestedQuantity: r.quantity,
    reason: `No eligible pharmacy serving PIN ${customerPincode} has ${r.quantity} unit(s) available`,
  }));

  const medicineSubtotalPaise = allocations
    .reduce((sum, a) => sum + BigInt(a.subtotalPaise), 0n)
    .toString();

  return {
    allocations,
    unavailableItems,
    splitCount: allocations.length,
    medicineSubtotalPaise,
  };
}
