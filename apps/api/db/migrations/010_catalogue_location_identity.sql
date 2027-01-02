-- Imported reference catalogue, optional pharmacy coordinates, and external sign-in identities.
-- Additive only: existing medicines, listings, users and sessions are untouched.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE medicines
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS "sourceRef" text,
  ADD COLUMN IF NOT EXISTS discontinued boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "medicineType" text,
  -- Dataset list price. Never a selling price: those live only in pharmacy_listings.
  ADD COLUMN IF NOT EXISTS "referencePricePaise" bigint CHECK ("referencePricePaise" > 0),
  ADD COLUMN IF NOT EXISTS "imagePath" text CHECK ("imagePath" LIKE '/medicine-images/%'),
  ADD COLUMN IF NOT EXISTS "imageSourceUrl" text,
  ADD COLUMN IF NOT EXISTS "imageLicense" text,
  ADD COLUMN IF NOT EXISTS "imageAttribution" text,
  ADD COLUMN IF NOT EXISTS "imageVerifiedBy" text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_medicines_source_ref
  ON medicines (source, "sourceRef") WHERE source IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_medicines_name_trgm ON medicines USING gin (name gin_trgm_ops) WHERE active;
CREATE INDEX IF NOT EXISTS idx_medicines_generic_trgm ON medicines USING gin ("genericName" gin_trgm_ops) WHERE active;

ALTER TABLE pharmacies
  ADD COLUMN IF NOT EXISTS latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  ADD COLUMN IF NOT EXISTS longitude double precision CHECK (longitude BETWEEN -180 AND 180);

CREATE TABLE IF NOT EXISTS user_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider = 'google'),
  subject text NOT NULL,
  email text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, subject),
  UNIQUE ("userId", provider)
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medeasy_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON user_identities TO medeasy_app;
  END IF;
END $$;
