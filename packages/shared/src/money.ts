/** All money is integer paise (bigint). Never use floats. */
export type Paise = bigint;
export const toPaise = (rupees: number): bigint => {
  if (!Number.isFinite(rupees)) throw new Error('Invalid amount');
  return BigInt(Math.round(rupees * 100));
};
export const formatINR = (paise: bigint): string => {
  const neg = paise < 0n;
  const abs = neg ? -paise : paise;
  const r = abs / 100n;
  const p = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}₹${r.toString()}.${p}`;
};
export const lineTotal = (unitPrice: bigint, qty: number): bigint => {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Quantity must be a positive integer');
  return unitPrice * BigInt(qty);
};
