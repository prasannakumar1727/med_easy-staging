-- Phase 7 (Startup Pilot MVP) additive forward-only migration:
-- 1) Customer password reset / account recovery tokens (SHA-256 hashed, single-use)
-- 2) Pharmacist <-> customer prescription clarification messages
-- 3) Lightweight customer support & complaint tickets
-- 4) Reliable order-status notification log with retry/failure visibility
-- 5) Admin daily payment & settlement reconciliation snapshots
-- 6) Failed-delivery tracking on deliveries & stale expiry timestamp on orders
-- Safe on existing medeasy_demo data: additive only, no drops, no destructive mutations.

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "tokenHash" text NOT NULL UNIQUE,
  "expiresAt" timestamptz NOT NULL,
  "usedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pw_reset_user ON password_reset_tokens ("userId", "createdAt" DESC);

CREATE TABLE IF NOT EXISTS prescription_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "prescriptionId" uuid NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  "senderId" uuid NOT NULL REFERENCES users(id),
  "senderRole" text NOT NULL CHECK ("senderRole" IN ('CUSTOMER', 'PHARMACIST')),
  body text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rx_messages_rx ON prescription_messages ("prescriptionId", "createdAt");

CREATE TABLE IF NOT EXISTS support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL REFERENCES users(id),
  "orderId" uuid REFERENCES orders(id),
  category text NOT NULL CHECK (category IN ('ORDER', 'PAYMENT', 'DELIVERY', 'PRESCRIPTION', 'ACCOUNT', 'OTHER')),
  subject text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  "adminNotes" text,
  "assignedToId" uuid REFERENCES users(id),
  "resolvedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets ("userId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets (status, "createdAt" DESC);

CREATE TABLE IF NOT EXISTS order_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid REFERENCES orders(id) ON DELETE CASCADE,
  "userId" uuid REFERENCES users(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('IN_APP', 'EMAIL', 'WHATSAPP')),
  "eventKey" text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'SENT', 'FAILED', 'SKIPPED')),
  attempts integer NOT NULL DEFAULT 0,
  "lastError" text,
  "sentAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_order_notif_order ON order_notifications ("orderId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_order_notif_status ON order_notifications (status, "createdAt" DESC);

CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "reportDate" date NOT NULL UNIQUE,
  "upiCapturedPaise" bigint NOT NULL DEFAULT 0,
  "codCollectedPaise" bigint NOT NULL DEFAULT 0,
  "codPendingPaise" bigint NOT NULL DEFAULT 0,
  "refundsProcessedPaise" bigint NOT NULL DEFAULT 0,
  "pharmacyPayablePaise" bigint NOT NULL DEFAULT 0,
  "pharmacySettledPaise" bigint NOT NULL DEFAULT 0,
  "deliveryPayablePaise" bigint NOT NULL DEFAULT 0,
  "deliverySettledPaise" bigint NOT NULL DEFAULT 0,
  "discrepancyCount" integer NOT NULL DEFAULT 0,
  notes text,
  "closedById" uuid REFERENCES users(id),
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE deliveries
  ADD COLUMN IF NOT EXISTS "failureReason" text,
  ADD COLUMN IF NOT EXISTS "failedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "attemptCount" integer NOT NULL DEFAULT 0;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS "expiredAt" timestamptz;
