-- Phase 5 additive forward-only migration:
-- 1) Independent per-fulfilment lifecycle audit (fulfilment_status_events)
-- 2) Rejection & reassignment audit history (fulfilment_reassignments)
-- 3) Explicit split-order delivery fee allocation & platform subsidy columns
-- 4) Item-level status & refunded tracking on order_items
-- 5) Partial refund linkage & idempotency on refunds
-- 6) Delivery settlement adjustments & subsidy columns
-- Safe on existing medeasy_demo data: additive only, no drops, no destructive changes.

ALTER TABLE fulfilment_orders
  ADD COLUMN IF NOT EXISTS "allocatedDeliveryFeePaise" bigint NOT NULL DEFAULT 0 CHECK ("allocatedDeliveryFeePaise" >= 0),
  ADD COLUMN IF NOT EXISTS "deliverySubsidyPaise" bigint NOT NULL DEFAULT 0 CHECK ("deliverySubsidyPaise" >= 0),
  ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS "cancelledAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "unavailableAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "unavailableReason" text,
  ADD COLUMN IF NOT EXISTS "reassignedFromFulfilmentId" uuid REFERENCES fulfilment_orders(id);

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS "medicineId" uuid REFERENCES medicines(id),
  ADD COLUMN IF NOT EXISTS "itemStatus" text NOT NULL DEFAULT 'ACTIVE'
    CHECK ("itemStatus" IN ('ACTIVE', 'CANCELLED', 'UNAVAILABLE', 'REASSIGNED')),
  ADD COLUMN IF NOT EXISTS "refundedPaise" bigint NOT NULL DEFAULT 0 CHECK ("refundedPaise" >= 0);

ALTER TABLE deliveries
  ADD COLUMN IF NOT EXISTS "assignedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "pickedUpAt" timestamptz;

ALTER TABLE refunds
  ADD COLUMN IF NOT EXISTS "orderId" uuid REFERENCES orders(id),
  ADD COLUMN IF NOT EXISTS "fulfilmentId" uuid REFERENCES fulfilment_orders(id),
  ADD COLUMN IF NOT EXISTS "orderItemId" uuid REFERENCES order_items(id),
  ADD COLUMN IF NOT EXISTS "refundType" text NOT NULL DEFAULT 'FULL'
    CHECK ("refundType" IN ('FULL', 'FULFILMENT', 'ITEM')),
  ADD COLUMN IF NOT EXISTS "deliveryRefundPaise" bigint NOT NULL DEFAULT 0 CHECK ("deliveryRefundPaise" >= 0),
  ADD COLUMN IF NOT EXISTS "idempotencyKey" text UNIQUE,
  ADD COLUMN IF NOT EXISTS "processedAt" timestamptz;

ALTER TABLE delivery_settlements
  ADD COLUMN IF NOT EXISTS "adjustmentPaise" bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "subsidyPaise" bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS fulfilment_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "fulfilmentId" uuid NOT NULL REFERENCES fulfilment_orders(id) ON DELETE CASCADE,
  "orderId" uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  "fromStatus" text,
  "toStatus" text NOT NULL,
  "actorId" uuid,
  note text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fulfilment_status_events_fulfilment
  ON fulfilment_status_events ("fulfilmentId", "createdAt");
CREATE INDEX IF NOT EXISTS idx_fulfilment_status_events_order
  ON fulfilment_status_events ("orderId", "createdAt");

CREATE TABLE IF NOT EXISTS fulfilment_reassignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  "fromFulfilmentId" uuid NOT NULL REFERENCES fulfilment_orders(id) ON DELETE CASCADE,
  "fromPharmacyId" uuid NOT NULL REFERENCES pharmacies(id),
  "toFulfilmentId" uuid REFERENCES fulfilment_orders(id),
  "toPharmacyId" uuid REFERENCES pharmacies(id),
  outcome text NOT NULL CHECK (outcome IN ('REASSIGNED', 'UNAVAILABLE')),
  reason text,
  "actorId" uuid,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fulfilment_reassignments_order
  ON fulfilment_reassignments ("orderId", "createdAt");

CREATE INDEX IF NOT EXISTS idx_refunds_order
  ON refunds ("orderId", "createdAt");
CREATE INDEX IF NOT EXISTS idx_refunds_fulfilment
  ON refunds ("fulfilmentId")
  WHERE "fulfilmentId" IS NOT NULL;

-- Safe idempotent backfills (only fill NULL / 0 defaults; never mutate financial ledger or existing prices).
UPDATE order_items oi
   SET "medicineId" = l."medicineId"
  FROM pharmacy_listings l
 WHERE oi."listingId" = l.id
   AND oi."medicineId" IS NULL;

UPDATE refunds r
   SET "orderId" = p."orderId"
  FROM payments p
 WHERE r."paymentId" = p.id
   AND r."orderId" IS NULL;

UPDATE fulfilment_orders f
   SET "allocatedDeliveryFeePaise" = o."deliveryFeePaise"
  FROM orders o
 WHERE f."orderId" = o.id
   AND f."allocatedDeliveryFeePaise" = 0
   AND (SELECT count(*) FROM fulfilment_orders f2 WHERE f2."orderId" = o.id) = 1
   AND o."deliveryFeePaise" > 0;

UPDATE fulfilment_orders f
   SET status = o.status
  FROM orders o
 WHERE f."orderId" = o.id
   AND f.status = 'PENDING'
   AND o.status IN (
     'AWAITING_PRESCRIPTION_REVIEW',
     'AWAITING_PHARMACY',
     'ACCEPTED',
     'PREPARING',
     'READY_FOR_DISPATCH',
     'OUT_FOR_DELIVERY',
     'DELIVERED',
     'REJECTED',
     'CANCELLED',
     'FAILED'
   )
   AND (SELECT count(*) FROM fulfilment_orders f2 WHERE f2."orderId" = o.id) = 1;
