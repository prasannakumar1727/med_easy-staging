export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'AWAITING_PRESCRIPTION_REVIEW'
  | 'AWAITING_PHARMACY'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY_FOR_DISPATCH'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'FAILED';
export type PaymentStatus =
  | 'UNPAID'
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'REFUND_PENDING'
  | 'REFUNDED';
export type PaymentMethod = 'UPI' | 'COD';

export const COD_MAX_AMOUNT_PAISE = 500000n; // ₹5,000.00 maximum order total for Cash on Delivery
export const UPI_VPA_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;

export function isValidUpiVpa(vpa: string | null | undefined): boolean {
  if (!vpa) return false;
  return UPI_VPA_REGEX.test(vpa.trim());
}

/** Builds a standards-compliant UPI deep link ONLY when given a valid complete VPA. */
export function buildUpiIntentLink(params: {
  vpa: string | null | undefined;
  payeeName: string;
  amountPaise: bigint | string | number;
  orderRef: string;
  transactionRef?: string;
}): string | null {
  if (!isValidUpiVpa(params.vpa)) return null;
  const paise = BigInt(params.amountPaise);
  if (paise <= 0n) return null;
  const amount = `${paise / 100n}.${(paise % 100n).toString().padStart(2, '0')}`;
  const query = new URLSearchParams({
    pa: params.vpa!.trim(),
    pn: params.payeeName.trim() || 'Med Easy',
    am: amount,
    cu: 'INR',
    tn: `Med Easy Order ${params.orderRef}`,
    ...(params.transactionRef ? { tr: params.transactionRef } : {}),
  });
  return `upi://pay?${query.toString()}`;
}

const T: Record<OrderStatus, OrderStatus[]> = {
  PENDING_PAYMENT: ['AWAITING_PRESCRIPTION_REVIEW', 'AWAITING_PHARMACY', 'CANCELLED', 'FAILED'],
  AWAITING_PRESCRIPTION_REVIEW: ['AWAITING_PHARMACY', 'REJECTED', 'CANCELLED'],
  AWAITING_PHARMACY: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY_FOR_DISPATCH', 'CANCELLED'],
  READY_FOR_DISPATCH: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  REJECTED: [],
  CANCELLED: [],
  FAILED: [],
};
export const canTransition = (from: OrderStatus, to: OrderStatus): boolean =>
  T[from]?.includes(to) ?? false;
export const assertTransition = (from: OrderStatus, to: OrderStatus): void => {
  if (!canTransition(from, to)) throw new Error(`Illegal order transition ${from} -> ${to}`);
};
/** Fulfilment may start once payment succeeded (or COD is pending collection) and (if required) Rx approved. */
export const canPharmacyAccept = (p: {
  payment: PaymentStatus;
  paymentMethod?: PaymentMethod;
  rxRequired: boolean;
  rxApproved: boolean;
  pharmacyVerified: boolean;
}) => {
  const paymentOk =
    p.payment === 'PAID' || (p.paymentMethod === 'COD' && p.payment === 'PENDING');
  return p.pharmacyVerified && paymentOk && (!p.rxRequired || p.rxApproved);
};
export const canDispatch = canPharmacyAccept;

export type FulfilmentStatus =
  | 'PENDING'
  | 'AWAITING_PRESCRIPTION_REVIEW'
  | 'AWAITING_PHARMACY'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY_FOR_DISPATCH'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'REJECTED'
  | 'REASSIGNED'
  | 'UNAVAILABLE'
  | 'CANCELLED'
  | 'FAILED';

const FULFILMENT_TRANSITIONS: Record<FulfilmentStatus, FulfilmentStatus[]> = {
  PENDING: ['AWAITING_PRESCRIPTION_REVIEW', 'AWAITING_PHARMACY', 'CANCELLED', 'FAILED'],
  AWAITING_PRESCRIPTION_REVIEW: ['AWAITING_PHARMACY', 'REJECTED', 'CANCELLED'],
  AWAITING_PHARMACY: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY_FOR_DISPATCH', 'CANCELLED'],
  READY_FOR_DISPATCH: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  REJECTED: ['REASSIGNED', 'UNAVAILABLE'],
  DELIVERED: [],
  REASSIGNED: [],
  UNAVAILABLE: [],
  CANCELLED: [],
  FAILED: [],
};

export const canFulfilmentTransition = (from: FulfilmentStatus, to: FulfilmentStatus): boolean =>
  FULFILMENT_TRANSITIONS[from]?.includes(to) ?? false;

export const assertFulfilmentTransition = (from: FulfilmentStatus, to: FulfilmentStatus): void => {
  if (!canFulfilmentTransition(from, to)) {
    throw new Error(`Illegal fulfilment transition ${from} -> ${to}`);
  }
};

const ACTIVE_RANK: Partial<Record<FulfilmentStatus, number>> = {
  PENDING: 0,
  AWAITING_PRESCRIPTION_REVIEW: 1,
  AWAITING_PHARMACY: 2,
  ACCEPTED: 3,
  PREPARING: 4,
  READY_FOR_DISPATCH: 5,
  OUT_FOR_DELIVERY: 6,
};

const RANK_TO_ORDER_STATUS: Record<number, OrderStatus> = {
  0: 'PENDING_PAYMENT',
  1: 'AWAITING_PRESCRIPTION_REVIEW',
  2: 'AWAITING_PHARMACY',
  3: 'ACCEPTED',
  4: 'PREPARING',
  5: 'READY_FOR_DISPATCH',
  6: 'OUT_FOR_DELIVERY',
};

/**
 * Derives the parent order's consolidated status strictly from its non-REASSIGNED child fulfilments.
 * Uses the minimum (most conservative) active stage so the parent NEVER reports OUT_FOR_DELIVERY
 * or DELIVERED while another fulfilment is still incomplete.
 */
export function deriveParentOrderStatus(
  childStatuses: FulfilmentStatus[],
  currentParentStatus: OrderStatus,
): OrderStatus {
  const effective = childStatuses.filter((s) => s !== 'REASSIGNED');
  if (effective.length === 0) return currentParentStatus;

  const active = effective.filter((s) => s in ACTIVE_RANK);
  if (active.length > 0) {
    let minRank = Infinity;
    for (const s of active) {
      const r = ACTIVE_RANK[s]!;
      if (r < minRank) minRank = r;
    }
    const derived = RANK_TO_ORDER_STATUS[minRank];
    if (derived === 'PENDING_PAYMENT' && currentParentStatus !== 'PENDING_PAYMENT') {
      return currentParentStatus;
    }
    return derived;
  }

  // Every effective fulfilment is in a terminal state.
  if (effective.includes('DELIVERED')) return 'DELIVERED';
  if (effective.every((s) => s === 'CANCELLED')) return 'CANCELLED';
  if (effective.every((s) => s === 'FAILED')) return 'FAILED';
  if (effective.every((s) => s === 'REJECTED' || s === 'UNAVAILABLE')) return 'REJECTED';
  return 'CANCELLED';
}

export const CANCELLABLE_FULFILMENT_STATUSES: ReadonlySet<FulfilmentStatus> = new Set([
  'PENDING',
  'AWAITING_PRESCRIPTION_REVIEW',
  'AWAITING_PHARMACY',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_DISPATCH',
]);
