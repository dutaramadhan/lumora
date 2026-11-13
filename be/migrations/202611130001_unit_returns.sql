-- Up Migration
CREATE TABLE lumora.return_receipts (
 reservation_unit_id uuid PRIMARY KEY REFERENCES lumora.reservation_units(id),
 receiver text NOT NULL CHECK(length(btrim(receiver)) BETWEEN 1 AND 150),
 evidence_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 previous_status text NOT NULL CHECK(previous_status='ON_RENT'),
 next_status text NOT NULL CHECK(next_status IN ('ON_RENT','RETURNED')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE lumora.unit_damages (
 return_item_id uuid PRIMARY KEY REFERENCES lumora.return_items(id),
 description text NOT NULL CHECK(length(btrim(description)) BETWEEN 1 AND 2500),
 estimated_cost bigint NOT NULL CHECK(estimated_cost>=0)
);
CREATE TABLE lumora.unit_damage_reviews (
 return_item_id uuid PRIMARY KEY REFERENCES lumora.unit_damages(return_item_id),
 final_cost bigint NOT NULL CHECK(final_cost>=0),
 evidence_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE lumora.unit_repair_closures (
 return_item_id uuid PRIMARY KEY REFERENCES lumora.unit_damages(return_item_id),
 cleared_at timestamptz NOT NULL CHECK(isfinite(cleared_at)),
 evidence_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE lumora.return_command_keys (
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 key_digest char(64) NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 reservation_id uuid NOT NULL REFERENCES lumora.reservations(id),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=16000),
 PRIMARY KEY(actor_id,key_digest)
);
CREATE FUNCTION lumora.guard_return_proof() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Return evidence is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM lumora.media_objects WHERE id=NEW.evidence_id AND kind='EVIDENCE' AND NOT archived FOR SHARE)
 OR NOT EXISTS(SELECT 1 FROM lumora.users WHERE id=NEW.actor_id AND is_active AND role IN ('ADMIN','OWNER') FOR SHARE)
 THEN RAISE EXCEPTION 'Private evidence and an active operator are required' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='return_receipts' THEN
   IF NOT EXISTS(SELECT 1 FROM lumora.reservation_units WHERE id=NEW.reservation_unit_id AND handed_over_at IS NOT NULL AND returned_at IS NOT NULL AND returned_at<=clock_timestamp())
   THEN RAISE EXCEPTION 'Receipt requires an actual unit return' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='unit_repair_closures' THEN
   IF NEW.cleared_at>clock_timestamp() OR NOT EXISTS(SELECT 1 FROM lumora.return_items WHERE id=NEW.return_item_id AND inspected_at<=NEW.cleared_at)
   THEN RAISE EXCEPTION 'Repair clearance must follow inspection' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_return_receipts BEFORE INSERT OR UPDATE OR DELETE ON lumora.return_receipts FOR EACH ROW EXECUTE FUNCTION lumora.guard_return_proof();
CREATE TRIGGER immutable_unit_damages BEFORE UPDATE OR DELETE ON lumora.unit_damages FOR EACH ROW EXECUTE FUNCTION lumora.reject_inventory_history_mutation();
CREATE TRIGGER immutable_unit_damage_reviews BEFORE INSERT OR UPDATE OR DELETE ON lumora.unit_damage_reviews FOR EACH ROW EXECUTE FUNCTION lumora.guard_return_proof();
CREATE TRIGGER immutable_unit_repair_closures BEFORE INSERT OR UPDATE OR DELETE ON lumora.unit_repair_closures FOR EACH ROW EXECUTE FUNCTION lumora.guard_return_proof();
CREATE TRIGGER immutable_return_command_keys BEFORE UPDATE OR DELETE ON lumora.return_command_keys FOR EACH ROW EXECUTE FUNCTION lumora.reject_inventory_history_mutation();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.return_receipts)
 OR EXISTS(SELECT 1 FROM lumora.unit_damages)
 OR EXISTS(SELECT 1 FROM lumora.return_command_keys)
 OR EXISTS(SELECT 1 FROM lumora.users)
 OR EXISTS(SELECT 1 FROM lumora.reservations)
 OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units','media_objects','media_approvals',
 'business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits',
 'payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys','payment_review_resolutions','reservation_events','reservation_command_keys',
 'inventory_photos','return_items','deposits','deposit_movements','damage_claims','damage_receipts','deposit_command_keys','deliveries','fulfillment_events','unit_movements','fulfillment_command_keys',
 'return_receipts','unit_damages','unit_damage_reviews','unit_repair_closures','return_command_keys'))
 THEN RAISE EXCEPTION 'Unit returns rollback requires untouched history; use forward repair'; END IF;
END $$;
DROP TABLE lumora.return_command_keys,lumora.unit_repair_closures,lumora.unit_damage_reviews,lumora.unit_damages,lumora.return_receipts;
DROP FUNCTION lumora.guard_return_proof();
