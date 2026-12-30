-- Phase 4 additive forward-only migration:
-- 1) Pharmacy & Delivery Partner UPI payout accounts + onboarding applications
-- 2) Pharmacy income audit & settlement ledger (5% deduction on medicine subtotal only)
-- 3) Delivery partner earnings & settlement ledger (separate from pharmacy commission)
-- 4) Multi-pharmacy split fulfilment columns on orders & fulfilment_orders

CREATE TABLE IF NOT EXISTS payout_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "entityType" text NOT NULL CHECK ("entityType" IN ('PHARMACY', 'DELIVERY_PARTNER')),
  "entityId" uuid NOT NULL,
  "ownerUserId" uuid NOT NULL REFERENCES users(id),
  "upiVpa" text NOT NULL,
  "accountHolderName" text NOT NULL,
  "verificationStatus" text NOT NULL DEFAULT 'PENDING_VERIFICATION'
    CHECK ("verificationStatus" IN ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED')),
  "verificationNotes" text,
  "verifiedById" uuid REFERENCES users(id),
  "verifiedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("entityType", "entityId")
);

CREATE INDEX IF NOT EXISTS idx_payout_accounts_owner ON payout_accounts ("ownerUserId");
CREATE INDEX IF NOT EXISTS idx_payout_accounts_status ON payout_accounts ("verificationStatus");

CREATE TABLE IF NOT EXISTS pharmacy_onboarding_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "applicantUserId" uuid REFERENCES users(id),
  "pharmacyName" text NOT NULL,
  "ownerName" text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL,
  city text NOT NULL,
  pincode text NOT NULL,
  "servicePincodes" text[] NOT NULL DEFAULT '{}',
  "licenseNumber" text NOT NULL,
  "documentReference" text NOT NULL,
  "upiVpa" text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK (status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
  "reviewNotes" text,
  "reviewedById" uuid REFERENCES users(id),
  "reviewedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS delivery_onboarding_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "applicantUserId" uuid REFERENCES users(id),
  "fullName" text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL,
  city text NOT NULL,
  "vehicleType" text NOT NULL,
  "identityDocRef" text NOT NULL,
  "upiVpa" text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK (status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
  "reviewNotes" text,
  "reviewedById" uuid REFERENCES users(id),
  "reviewedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pharmacy_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL REFERENCES orders(id),
  "fulfilmentId" uuid NOT NULL UNIQUE REFERENCES fulfilment_orders(id),
  "pharmacyId" uuid NOT NULL REFERENCES pharmacies(id),
  "medicineSubtotalPaise" bigint NOT NULL CHECK ("medicineSubtotalPaise" >= 0),
  "commissionBps" integer NOT NULL DEFAULT 500 CHECK ("commissionBps" >= 0 AND "commissionBps" <= 10000),
  "deductionPaise" bigint NOT NULL CHECK ("deductionPaise" >= 0),
  "netPayablePaise" bigint NOT NULL CHECK ("netPayablePaise" >= 0),
  "adjustmentPaise" bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'PENDING_SETTLEMENT'
    CHECK (status IN ('ACCRUED', 'PENDING_SETTLEMENT', 'SETTLED', 'REVERSED', 'HOLD')),
  "settlementRef" text UNIQUE,
  "payoutVpaMasked" text,
  "settledById" uuid REFERENCES users(id),
  "settledAt" timestamptz,
  "notes" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_settlements_pharmacy ON pharmacy_settlements ("pharmacyId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_pharmacy_settlements_status ON pharmacy_settlements (status, "createdAt" DESC);

CREATE TABLE IF NOT EXISTS delivery_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL REFERENCES orders(id),
  "fulfilmentId" uuid NOT NULL UNIQUE REFERENCES fulfilment_orders(id),
  "deliveryId" uuid NOT NULL REFERENCES deliveries(id),
  "partnerId" uuid NOT NULL REFERENCES users(id),
  "deliveryFeePaise" bigint NOT NULL CHECK ("deliveryFeePaise" >= 0),
  "payoutPaise" bigint NOT NULL CHECK ("payoutPaise" >= 0),
  status text NOT NULL DEFAULT 'PENDING_SETTLEMENT'
    CHECK (status IN ('PENDING_SETTLEMENT', 'SETTLED', 'REVERSED')),
  "settlementRef" text UNIQUE,
  "payoutVpaMasked" text,
  "settledById" uuid REFERENCES users(id),
  "settledAt" timestamptz,
  "notes" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_delivery_settlements_partner ON delivery_settlements ("partnerId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_settlements_status ON delivery_settlements (status, "createdAt" DESC);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS "isSplitOrder" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "deliveryMode" text NOT NULL DEFAULT 'SINGLE';

ALTER TABLE fulfilment_orders
  ADD COLUMN IF NOT EXISTS "medicineSubtotalPaise" bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "rejectionReason" text,
  ADD COLUMN IF NOT EXISTS "reassignedFromPharmacyId" uuid;

-- Safely backfill existing fulfilment medicine subtotals (idempotent, never touches delivery fees).
UPDATE fulfilment_orders f
   SET "medicineSubtotalPaise" = COALESCE(
     (SELECT sum(oi."totalPaise") FROM order_items oi WHERE oi."fulfilmentId" = f.id),
     0
   )
 WHERE f."medicineSubtotalPaise" = 0;
