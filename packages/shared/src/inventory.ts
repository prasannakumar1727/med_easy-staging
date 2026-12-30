export interface BatchLike {
  id: string;
  expiryDate: Date;
  quantityOnHand: number;
  quantityReserved: number;
  recalled: boolean;
  blocked?: boolean;
}
export const availableQty = (b: BatchLike) => Math.max(0, b.quantityOnHand - b.quantityReserved);
export const isSellable = (b: BatchLike, now: Date, minShelfLifeDays = 0) => {
  const cutoff = new Date(now.getTime() + minShelfLifeDays * 86_400_000);
  return !b.recalled && !b.blocked && b.expiryDate > cutoff && availableQty(b) > 0;
};
export interface Allocation {
  batchId: string;
  quantity: number;
}
/** First-Expiry-First-Out allocation. Returns null when stock is insufficient. */
export function allocateFefo(batches: BatchLike[], qty: number, now: Date): Allocation[] | null {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Quantity must be a positive integer');
  const sorted = batches
    .filter((b) => isSellable(b, now))
    .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());
  const out: Allocation[] = [];
  let remaining = qty;
  for (const b of sorted) {
    if (remaining === 0) break;
    const take = Math.min(remaining, availableQty(b));
    out.push({ batchId: b.id, quantity: take });
    remaining -= take;
  }
  return remaining === 0 ? out : null;
}
