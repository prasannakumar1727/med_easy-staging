CREATE TABLE demo_record_registry (
  dataset text NOT NULL,
  "fixtureKey" text NOT NULL,
  "entityType" text NOT NULL,
  "entityId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dataset, "fixtureKey"),
  UNIQUE (dataset, "entityType", "entityId")
);

CREATE INDEX idx_demo_record_registry_entity
  ON demo_record_registry ("entityType", "entityId");
