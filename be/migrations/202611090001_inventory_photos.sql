-- Up Migration
CREATE TABLE lumora.inventory_photos (
 id uuid PRIMARY KEY,
 unit_id uuid NOT NULL REFERENCES lumora.inventory_units(id),
 evidence_id uuid NOT NULL UNIQUE REFERENCES lumora.media_objects(id),
 caption text NOT NULL CHECK(length(btrim(caption)) BETWEEN 1 AND 300),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at))
);
CREATE INDEX inventory_photos_unit_idx ON lumora.inventory_photos(unit_id,created_at DESC,id DESC);
CREATE INDEX inventory_photos_actor_idx ON lumora.inventory_photos(actor_id);
CREATE FUNCTION lumora.guard_inventory_photo() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Unit photo history is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM lumora.media_objects WHERE id=NEW.evidence_id AND kind='EVIDENCE' AND NOT archived)
 THEN RAISE EXCEPTION 'Unit photo requires unarchived private evidence'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER inventory_photo_history BEFORE INSERT OR UPDATE OR DELETE ON lumora.inventory_photos
 FOR EACH ROW EXECUTE FUNCTION lumora.guard_inventory_photo();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.inventory_photos)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits',
 'payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys','payment_review_resolutions','reservation_events','reservation_command_keys','inventory_photos'))
 THEN RAISE EXCEPTION 'Unit photo rollback requires empty history; use forward repair'; END IF;
END $$;
DROP TABLE lumora.inventory_photos;
DROP FUNCTION lumora.guard_inventory_photo();
