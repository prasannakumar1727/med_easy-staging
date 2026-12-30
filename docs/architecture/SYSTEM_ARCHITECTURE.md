# System architecture

Browser -> Next.js (rewrites `/api/v1/*`) -> NestJS API -> PostgreSQL; Redis/BullMQ runs `refill-reminders` (hourly repeatable job calling the idempotent `RefillsService.runDueReminders`).
Order lifecycle: PENDING_PAYMENT -> (AWAITING_PRESCRIPTION_REVIEW) -> AWAITING_PHARMACY -> ACCEPTED -> PREPARING -> READY_FOR_DISPATCH -> OUT_FOR_DELIVERY -> DELIVERED; side exits REJECTED / CANCELLED / FAILED. Payment status is a separate column. State changes use compare-and-set `UPDATE ... WHERE status=$from`.
Stock: reserve on checkout (FEFO, locked rows) -> release on cancel/reject/failed payment (status-guarded, once) -> consume when delivery partner picks up.
One pharmacy per order (MVP); `fulfilment_orders` allows splitting later.
