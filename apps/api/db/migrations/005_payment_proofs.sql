-- Additive migration: customer-submitted UPI payment screenshots for pharmacist/pharmacy verification.
CREATE TABLE IF NOT EXISTS payment_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  "customerId" uuid NOT NULL REFERENCES users(id),
  "storageKey" text NOT NULL UNIQUE,
  "mimeType" text NOT NULL,
  "sizeBytes" integer NOT NULL,
  sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING_VERIFICATION'
    CHECK (status IN ('PENDING_VERIFICATION', 'APPROVED', 'REJECTED')),
  "reviewedById" uuid REFERENCES users(id),
  "reviewNotes" text,
  "reviewedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_proofs_order ON payment_proofs ("orderId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_payment_proofs_status ON payment_proofs (status, "createdAt");
