/**
 * Refill estimates are CONVENIENCE reminders based on user-supplied numbers.
 * They are NOT clinical advice and may be wrong; users can always correct them.
 */
export const IST_OFFSET_MIN = 330; // Asia/Kolkata has no DST
export const REMINDER_LEAD_DAYS = 3;

export interface RefillInput {
  lastRefillAt: Date;
  unitsSupplied: number;
  unitsPerDay: number;
  userAdjustmentDays?: number;
}
export function estimateRunOut(i: RefillInput): Date {
  if (!(i.unitsPerDay > 0) || !(i.unitsSupplied > 0))
    throw new Error('unitsPerDay and unitsSupplied must be positive');
  const days = Math.floor(i.unitsSupplied / i.unitsPerDay) + (i.userAdjustmentDays ?? 0);
  return new Date(i.lastRefillAt.getTime() + Math.max(0, days) * 86_400_000);
}
/** Reminder targeted at 10:00 IST, 3 days before run-out; returned as a UTC instant. */
export function reminderAt(runOut: Date, leadDays = REMINDER_LEAD_DAYS, hourIst = 10): Date {
  const ist = new Date(runOut.getTime() + IST_OFFSET_MIN * 60_000);
  const y = ist.getUTCFullYear(),
    m = ist.getUTCMonth(),
    d = ist.getUTCDate() - leadDays;
  return new Date(Date.UTC(y, m, d, hourIst, 0, 0) - IST_OFFSET_MIN * 60_000);
}
export const istDateLabel = (d: Date) =>
  new Date(d.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
