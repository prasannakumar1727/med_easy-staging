CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  phone text UNIQUE,
  "fullName" text NOT NULL,
  "passwordHash" text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  "failedLogins" integer NOT NULL DEFAULT 0,
  "lockedUntil" timestamptz,
  "mfaEnabled" boolean NOT NULL DEFAULT false,
  "mfaSecret" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL,
  "tokenHash" text NOT NULL UNIQUE,
  "csrfToken" text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "revokedAt" timestamptz,
  "mfaVerified" boolean NOT NULL DEFAULT false,
  "lastAuthAt" timestamptz NOT NULL DEFAULT now(),
  ip text,
  "userAgent" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE
);

CREATE TABLE permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE
);

CREATE TABLE role_permissions (
  "roleId" uuid NOT NULL,
  "permissionId" uuid NOT NULL,
  PRIMARY KEY ("roleId","permissionId")
);

CREATE TABLE user_role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL,
  "roleId" uuid NOT NULL,
  UNIQUE ("userId","roleId")
);

CREATE TABLE addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL,
  line1 text NOT NULL,
  line2 text,
  city text NOT NULL,
  state text NOT NULL DEFAULT 'Tamil Nadu',
  pincode text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL,
  purpose text NOT NULL,
  version text NOT NULL,
  granted boolean NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pharmacies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  city text NOT NULL,
  pincode text NOT NULL,
  "servicePincodes" text[] NOT NULL DEFAULT '{}',
  "verificationStatus" text NOT NULL DEFAULT 'PENDING',
  "verifiedAt" timestamptz,
  "verifiedById" uuid,
  "ownerPhone" text,
  "whatsappEnabled" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pharmacy_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL,
  "pharmacyId" uuid NOT NULL,
  "roleName" text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  UNIQUE ("userId","pharmacyId")
);

CREATE TABLE pharmacy_licenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "pharmacyId" uuid NOT NULL,
  "licenseNumber" text NOT NULL,
  authority text NOT NULL DEFAULT 'Tamil Nadu State Licensing Authority',
  "validUntil" timestamptz,
  verified boolean NOT NULL DEFAULT false
);

CREATE TABLE pharmacist_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL UNIQUE,
  "registrationNumber" text NOT NULL,
  council text NOT NULL DEFAULT 'Tamil Nadu State Pharmacy Council',
  verified boolean NOT NULL DEFAULT false,
  "verifiedAt" timestamptz
);

CREATE TABLE medicine_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE
);

CREATE TABLE medicines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  "genericName" text,
  manufacturer text,
  "packSize" text,
  "categoryId" uuid,
  "requiresRx" boolean NOT NULL DEFAULT false,
  "scheduleNote" text,
  "isChronicEligible" boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE pharmacy_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "pharmacyId" uuid NOT NULL,
  "medicineId" uuid NOT NULL,
  "pricePaise" bigint NOT NULL,
  "mrpPaise" bigint NOT NULL,
  active boolean NOT NULL DEFAULT true,
  UNIQUE ("pharmacyId","medicineId")
);

CREATE TABLE inventory_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "pharmacyId" uuid NOT NULL,
  "listingId" uuid NOT NULL,
  "batchNumber" text NOT NULL,
  "expiryDate" date NOT NULL,
  "quantityOnHand" integer NOT NULL,
  "quantityReserved" integer NOT NULL DEFAULT 0,
  recalled boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("listingId","batchNumber")
);

CREATE TABLE stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "batchId" uuid NOT NULL,
  type text NOT NULL,
  quantity integer NOT NULL,
  reason text,
  "actorId" uuid,
  "refType" text,
  "refId" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "batchId" uuid NOT NULL,
  "orderItemId" uuid NOT NULL,
  quantity integer NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "releasedAt" timestamptz
);

CREATE TABLE product_recalls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "medicineId" uuid NOT NULL,
  "batchNumber" text NOT NULL,
  reason text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "customerId" uuid NOT NULL,
  status text NOT NULL DEFAULT 'UPLOADED',
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE prescription_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "prescriptionId" uuid NOT NULL,
  "storageKey" text NOT NULL UNIQUE,
  "mimeType" text NOT NULL,
  "sizeBytes" integer NOT NULL,
  sha256 text NOT NULL,
  "scanStatus" text NOT NULL DEFAULT 'PENDING',
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE prescription_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "prescriptionId" uuid NOT NULL,
  "pharmacistId" uuid NOT NULL,
  decision text NOT NULL,
  notes text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "customerId" uuid NOT NULL,
  status text NOT NULL DEFAULT 'PENDING_PAYMENT',
  "paymentStatus" text NOT NULL DEFAULT 'UNPAID',
  "subtotalPaise" bigint NOT NULL,
  "deliveryFeePaise" bigint NOT NULL DEFAULT 0,
  "totalPaise" bigint NOT NULL,
  "rxRequired" boolean NOT NULL DEFAULT false,
  "prescriptionId" uuid,
  "idempotencyKey" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("customerId","idempotencyKey")
);

CREATE TABLE order_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL UNIQUE,
  line1 text NOT NULL,
  line2 text,
  city text NOT NULL,
  state text NOT NULL,
  pincode text NOT NULL
);

CREATE TABLE fulfilment_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL,
  "pharmacyId" uuid NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  "acceptedAt" timestamptz,
  "acceptedById" uuid
);

CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL,
  "fulfilmentId" uuid NOT NULL,
  "listingId" uuid NOT NULL,
  "medicineName" text NOT NULL,
  quantity integer NOT NULL,
  "unitPricePaise" bigint NOT NULL,
  "totalPaise" bigint NOT NULL
);

CREATE TABLE order_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL,
  "fromStatus" text,
  "toStatus" text NOT NULL,
  "actorId" uuid,
  note text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid NOT NULL,
  provider text NOT NULL,
  "providerRef" text NOT NULL UNIQUE,
  "amountPaise" bigint NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "paymentId" uuid,
  provider text NOT NULL,
  "providerEventId" text NOT NULL,
  type text NOT NULL,
  "rawHash" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider,"providerEventId")
);

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "paymentId" uuid NOT NULL,
  "amountPaise" bigint NOT NULL,
  status text NOT NULL DEFAULT 'REQUESTED',
  "requestedById" uuid NOT NULL,
  "approvedById" uuid,
  reason text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE financial_ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" uuid,
  "entryType" text NOT NULL,
  "amountPaise" bigint NOT NULL,
  "reversesId" uuid,
  memo text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chronic_refill_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "customerId" uuid NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  "whatsappOptIn" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chronic_refill_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "planId" uuid NOT NULL,
  "medicineId" uuid NOT NULL,
  "unitsSupplied" integer NOT NULL,
  "unitsPerDay" double precision NOT NULL,
  "lastRefillAt" timestamptz NOT NULL,
  "adjustmentDays" integer NOT NULL DEFAULT 0,
  "nextReminderAt" timestamptz,
  "estimatedRunOut" timestamptz,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE refill_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "itemId" uuid NOT NULL,
  "dueFor" timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  "sentAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("itemId","dueFor")
);

CREATE TABLE refill_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "itemId" uuid NOT NULL,
  type text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notification_preferences (
  "userId" uuid PRIMARY KEY,
  whatsapp boolean NOT NULL DEFAULT false
);

CREATE TABLE whatsapp_message_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  simulated boolean NOT NULL DEFAULT false,
  "templateKey" text NOT NULL,
  "toHash" text NOT NULL,
  status text NOT NULL,
  "providerMessageId" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE action_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tokenHash" text NOT NULL UNIQUE,
  "fulfilmentId" uuid NOT NULL,
  "pharmacyId" uuid NOT NULL,
  action text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "usedAt" timestamptz
);

CREATE TABLE webhook_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  "eventId" text NOT NULL,
  "receivedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider,"eventId")
);

CREATE TABLE idempotency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  key text NOT NULL,
  "resultRef" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope,key)
);

CREATE TABLE deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "fulfilmentId" uuid NOT NULL UNIQUE,
  "partnerId" uuid,
  status text NOT NULL DEFAULT 'ASSIGNED',
  "proofNote" text,
  "deliveredAt" timestamptz
);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "actorId" uuid,
  action text NOT NULL,
  "entityType" text NOT NULL,
  "entityId" text,
  "pharmacyId" uuid,
  meta jsonb,
  "requestId" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL,
  "userId" uuid,
  ip text,
  detail text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE user_sessions ADD FOREIGN KEY ("userId") REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE role_permissions ADD FOREIGN KEY ("roleId") REFERENCES roles(id) ON DELETE CASCADE;
ALTER TABLE role_permissions ADD FOREIGN KEY ("permissionId") REFERENCES permissions(id) ON DELETE CASCADE;
ALTER TABLE user_role_assignments ADD FOREIGN KEY ("userId") REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE user_role_assignments ADD FOREIGN KEY ("roleId") REFERENCES roles(id);
ALTER TABLE addresses ADD FOREIGN KEY ("userId") REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE user_consents ADD FOREIGN KEY ("userId") REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE pharmacy_memberships ADD FOREIGN KEY ("userId") REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE pharmacy_memberships ADD FOREIGN KEY ("pharmacyId") REFERENCES pharmacies(id) ON DELETE CASCADE;
ALTER TABLE pharmacy_licenses ADD FOREIGN KEY ("pharmacyId") REFERENCES pharmacies(id) ON DELETE CASCADE;
ALTER TABLE medicines ADD FOREIGN KEY ("categoryId") REFERENCES medicine_categories(id);
ALTER TABLE pharmacy_listings ADD FOREIGN KEY ("pharmacyId") REFERENCES pharmacies(id) ON DELETE CASCADE;
ALTER TABLE pharmacy_listings ADD FOREIGN KEY ("medicineId") REFERENCES medicines(id);
ALTER TABLE inventory_batches ADD FOREIGN KEY ("pharmacyId") REFERENCES pharmacies(id) ON DELETE CASCADE;
ALTER TABLE inventory_batches ADD FOREIGN KEY ("listingId") REFERENCES pharmacy_listings(id) ON DELETE CASCADE;
ALTER TABLE stock_movements ADD FOREIGN KEY ("batchId") REFERENCES inventory_batches(id);
ALTER TABLE stock_reservations ADD FOREIGN KEY ("batchId") REFERENCES inventory_batches(id);
ALTER TABLE stock_reservations ADD FOREIGN KEY ("orderItemId") REFERENCES order_items(id);
ALTER TABLE prescriptions ADD FOREIGN KEY ("customerId") REFERENCES users(id);
ALTER TABLE prescription_documents ADD FOREIGN KEY ("prescriptionId") REFERENCES prescriptions(id) ON DELETE CASCADE;
ALTER TABLE prescription_reviews ADD FOREIGN KEY ("prescriptionId") REFERENCES prescriptions(id);
ALTER TABLE orders ADD FOREIGN KEY ("customerId") REFERENCES users(id);
ALTER TABLE orders ADD FOREIGN KEY ("prescriptionId") REFERENCES prescriptions(id);
ALTER TABLE order_addresses ADD FOREIGN KEY ("orderId") REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE fulfilment_orders ADD FOREIGN KEY ("orderId") REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE fulfilment_orders ADD FOREIGN KEY ("pharmacyId") REFERENCES pharmacies(id);
ALTER TABLE order_items ADD FOREIGN KEY ("orderId") REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE order_items ADD FOREIGN KEY ("fulfilmentId") REFERENCES fulfilment_orders(id) ON DELETE CASCADE;
ALTER TABLE order_status_events ADD FOREIGN KEY ("orderId") REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE payments ADD FOREIGN KEY ("orderId") REFERENCES orders(id);
ALTER TABLE payment_events ADD FOREIGN KEY ("paymentId") REFERENCES payments(id);
ALTER TABLE refunds ADD FOREIGN KEY ("paymentId") REFERENCES payments(id);
ALTER TABLE chronic_refill_plans ADD FOREIGN KEY ("customerId") REFERENCES users(id);
ALTER TABLE chronic_refill_items ADD FOREIGN KEY ("planId") REFERENCES chronic_refill_plans(id) ON DELETE CASCADE;
ALTER TABLE refill_reminders ADD FOREIGN KEY ("itemId") REFERENCES chronic_refill_items(id) ON DELETE CASCADE;
ALTER TABLE action_tokens ADD FOREIGN KEY ("fulfilmentId") REFERENCES fulfilment_orders(id) ON DELETE CASCADE;
ALTER TABLE deliveries ADD FOREIGN KEY ("fulfilmentId") REFERENCES fulfilment_orders(id) ON DELETE CASCADE;

CREATE INDEX ON user_sessions ("userId");
CREATE INDEX ON addresses ("userId");
CREATE INDEX ON user_consents ("userId",purpose,"createdAt");
CREATE INDEX ON pharmacy_memberships ("pharmacyId");
CREATE INDEX ON pharmacy_licenses ("pharmacyId");
CREATE INDEX ON medicines (name);
CREATE INDEX ON medicines ("genericName");
CREATE INDEX ON pharmacy_listings ("medicineId");
CREATE INDEX ON inventory_batches ("pharmacyId","listingId","expiryDate");
CREATE INDEX ON stock_movements ("batchId","createdAt");
CREATE INDEX ON stock_reservations ("orderItemId");
CREATE INDEX ON prescriptions ("customerId");
CREATE INDEX ON prescriptions (status);
CREATE INDEX ON prescription_reviews ("prescriptionId");
CREATE INDEX ON orders ("customerId","createdAt");
CREATE INDEX ON fulfilment_orders ("pharmacyId",status);
CREATE INDEX ON order_items ("orderId");
CREATE INDEX ON order_status_events ("orderId","createdAt");
CREATE INDEX ON payments ("orderId");
CREATE INDEX ON financial_ledger_entries ("orderId");
CREATE INDEX ON chronic_refill_plans ("customerId");
CREATE INDEX ON chronic_refill_items ("nextReminderAt",active);
CREATE INDEX ON deliveries ("partnerId");
CREATE INDEX ON audit_events ("entityType","entityId");
CREATE INDEX ON audit_events ("createdAt");
CREATE INDEX ON security_events (type,"createdAt");
