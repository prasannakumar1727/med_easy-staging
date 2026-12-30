-- Phase 8 additive forward-only migration:
-- PostgreSQL Least-Privilege Runtime Role (`medeasy_app`) & Row Level Security (RLS)
-- Uses SECURITY DEFINER helper functions (with fixed search_path = public) so cross-table
-- RLS policies between orders, fulfilment_orders, deliveries, and prescriptions never recurse.
-- Safe on medeasy_demo: additive only, no drops, no destructive changes.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medeasy_app') THEN
    GRANT USAGE ON SCHEMA public TO medeasy_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO medeasy_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO medeasy_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON financial_ledger_entries FROM medeasy_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM medeasy_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON order_addresses FROM medeasy_app;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_current_pharmacy_ids() RETURNS uuid[]
  LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN COALESCE(current_setting('app.pharmacy_ids', true), '') = '' THEN ARRAY[]::uuid[]
    ELSE string_to_array(current_setting('app.pharmacy_ids', true), ',')::uuid[]
  END;
$$;

CREATE OR REPLACE FUNCTION app_is_privileged() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT current_setting('app.is_admin', true) = 'true'
      OR current_setting('app.bypass_rls', true) = 'true';
$$;

-- Non-recursive SECURITY DEFINER membership helpers (owner bypasses RLS safely).
CREATE OR REPLACE FUNCTION rls_order_owned_by_user(p_order_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM orders o WHERE o.id = p_order_id AND o."customerId" = app_current_user_id()
  );
$$;

CREATE OR REPLACE FUNCTION rls_order_visible_to_staff(p_order_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM fulfilment_orders f
     WHERE f."orderId" = p_order_id
       AND (
         f."pharmacyId" = ANY(app_current_pharmacy_ids())
         OR EXISTS (
           SELECT 1 FROM deliveries d
            WHERE d."fulfilmentId" = f.id AND d."partnerId" = app_current_user_id()
         )
       )
  );
$$;

CREATE OR REPLACE FUNCTION rls_fulfilment_assigned_to_rider(p_fulfilment_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM deliveries d
     WHERE d."fulfilmentId" = p_fulfilment_id AND d."partnerId" = app_current_user_id()
  );
$$;

CREATE OR REPLACE FUNCTION rls_rx_linked_to_pharmacy(p_rx_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM orders o
    JOIN fulfilment_orders f ON f."orderId" = o.id
     WHERE o."prescriptionId" = p_rx_id
       AND f."pharmacyId" = ANY(app_current_pharmacy_ids())
  );
$$;

CREATE OR REPLACE FUNCTION rls_rx_owned_by_user(p_rx_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM prescriptions p
     WHERE p.id = p_rx_id AND p."customerId" = app_current_user_id()
  );
$$;

-- Enable RLS on sensitive tenant & financial tables
ALTER TABLE addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescription_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE fulfilment_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmacy_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE payout_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_addresses_tenant ON addresses;
CREATE POLICY rls_addresses_tenant ON addresses
  USING (app_is_privileged() OR "userId" = app_current_user_id())
  WITH CHECK (app_is_privileged() OR "userId" = app_current_user_id());

DROP POLICY IF EXISTS rls_carts_tenant ON customer_carts;
CREATE POLICY rls_carts_tenant ON customer_carts
  USING (app_is_privileged() OR "customerId" = app_current_user_id())
  WITH CHECK (app_is_privileged() OR "customerId" = app_current_user_id());

DROP POLICY IF EXISTS rls_prescriptions_tenant ON prescriptions;
CREATE POLICY rls_prescriptions_tenant ON prescriptions
  USING (
    app_is_privileged()
    OR "customerId" = app_current_user_id()
    OR rls_rx_linked_to_pharmacy(id)
  )
  WITH CHECK (app_is_privileged() OR "customerId" = app_current_user_id());

DROP POLICY IF EXISTS rls_rx_messages_tenant ON prescription_messages;
CREATE POLICY rls_rx_messages_tenant ON prescription_messages
  USING (
    app_is_privileged()
    OR rls_rx_owned_by_user("prescriptionId")
    OR rls_rx_linked_to_pharmacy("prescriptionId")
  )
  WITH CHECK (app_is_privileged() OR "senderId" = app_current_user_id());

DROP POLICY IF EXISTS rls_orders_tenant ON orders;
CREATE POLICY rls_orders_tenant ON orders
  USING (
    app_is_privileged()
    OR "customerId" = app_current_user_id()
    OR rls_order_visible_to_staff(id)
  )
  WITH CHECK (app_is_privileged() OR "customerId" = app_current_user_id());

DROP POLICY IF EXISTS rls_fulfilments_tenant ON fulfilment_orders;
CREATE POLICY rls_fulfilments_tenant ON fulfilment_orders
  USING (
    app_is_privileged()
    OR "pharmacyId" = ANY(app_current_pharmacy_ids())
    OR rls_order_owned_by_user("orderId")
    OR rls_fulfilment_assigned_to_rider(id)
  )
  WITH CHECK (
    app_is_privileged()
    OR "pharmacyId" = ANY(app_current_pharmacy_ids())
    OR rls_order_owned_by_user("orderId")
  );

DROP POLICY IF EXISTS rls_pharmacy_settlements_tenant ON pharmacy_settlements;
CREATE POLICY rls_pharmacy_settlements_tenant ON pharmacy_settlements
  USING (app_is_privileged() OR "pharmacyId" = ANY(app_current_pharmacy_ids()))
  WITH CHECK (app_is_privileged() OR "pharmacyId" = ANY(app_current_pharmacy_ids()));

DROP POLICY IF EXISTS rls_delivery_settlements_tenant ON delivery_settlements;
CREATE POLICY rls_delivery_settlements_tenant ON delivery_settlements
  USING (app_is_privileged() OR "partnerId" = app_current_user_id())
  WITH CHECK (app_is_privileged() OR "partnerId" = app_current_user_id());

DROP POLICY IF EXISTS rls_payout_accounts_tenant ON payout_accounts;
CREATE POLICY rls_payout_accounts_tenant ON payout_accounts
  USING (
    app_is_privileged()
    OR "ownerUserId" = app_current_user_id()
    OR ("entityType" = 'PHARMACY' AND "entityId" = ANY(app_current_pharmacy_ids()))
    OR ("entityType" = 'DELIVERY_PARTNER' AND "entityId" = app_current_user_id())
  )
  WITH CHECK (
    app_is_privileged()
    OR "ownerUserId" = app_current_user_id()
    OR ("entityType" = 'PHARMACY' AND "entityId" = ANY(app_current_pharmacy_ids()))
    OR ("entityType" = 'DELIVERY_PARTNER' AND "entityId" = app_current_user_id())
  );

DROP POLICY IF EXISTS rls_support_tickets_tenant ON support_tickets;
CREATE POLICY rls_support_tickets_tenant ON support_tickets
  USING (app_is_privileged() OR "userId" = app_current_user_id())
  WITH CHECK (app_is_privileged() OR "userId" = app_current_user_id());
