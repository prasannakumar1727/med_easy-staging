-- Integrity constraints, append-only ledger, status checks.
ALTER TABLE inventory_batches
  ADD CONSTRAINT chk_batch_onhand_nonneg CHECK ("quantityOnHand" >= 0),
  ADD CONSTRAINT chk_batch_reserved_nonneg CHECK ("quantityReserved" >= 0),
  ADD CONSTRAINT chk_batch_reserved_le_onhand CHECK ("quantityReserved" <= "quantityOnHand");
ALTER TABLE order_items
  ADD CONSTRAINT chk_item_qty_pos CHECK (quantity > 0),
  ADD CONSTRAINT chk_item_prices_nonneg CHECK ("unitPricePaise" >= 0 AND "totalPaise" >= 0);
ALTER TABLE stock_reservations ADD CONSTRAINT chk_resv_qty_pos CHECK (quantity > 0);
ALTER TABLE orders
  ADD CONSTRAINT chk_order_amounts CHECK ("subtotalPaise" >= 0 AND "deliveryFeePaise" >= 0 AND "totalPaise" = "subtotalPaise" + "deliveryFeePaise");
ALTER TABLE pharmacy_listings ADD CONSTRAINT chk_listing_prices CHECK ("pricePaise" >= 0 AND "mrpPaise" >= "pricePaise");
ALTER TABLE payments ADD CONSTRAINT chk_payment_amt CHECK ("amountPaise" > 0);
ALTER TABLE refunds ADD CONSTRAINT chk_refund_amt CHECK ("amountPaise" > 0);
ALTER TABLE chronic_refill_items
  ADD CONSTRAINT chk_refill_units CHECK ("unitsSupplied" > 0 AND "unitsPerDay" > 0);
ALTER TABLE pharmacies ADD CONSTRAINT chk_pharmacy_status CHECK ("verificationStatus" IN ('PENDING','VERIFIED','REJECTED','SUSPENDED'));
ALTER TABLE orders ADD CONSTRAINT chk_order_status CHECK (status IN ('PENDING_PAYMENT','AWAITING_PRESCRIPTION_REVIEW','AWAITING_PHARMACY','ACCEPTED','PREPARING','READY_FOR_DISPATCH','OUT_FOR_DELIVERY','DELIVERED','REJECTED','CANCELLED','FAILED'));
ALTER TABLE orders ADD CONSTRAINT chk_payment_status CHECK ("paymentStatus" IN ('UNPAID','PENDING','PAID','FAILED','REFUND_PENDING','REFUNDED'));

-- Append-only financial ledger: corrections must be reversing entries.
CREATE OR REPLACE FUNCTION forbid_ledger_mutation() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'financial_ledger_entries is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_ledger_immutable BEFORE UPDATE OR DELETE ON financial_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
-- Order address snapshot is immutable.
CREATE TRIGGER trg_order_address_immutable BEFORE UPDATE ON order_addresses
  FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE INDEX idx_medicines_name_lower ON medicines (lower(name));
