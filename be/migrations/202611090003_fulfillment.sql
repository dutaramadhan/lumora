-- Up Migration
ALTER TABLE lumora.reservation_units ADD CONSTRAINT reservation_unit_booking_identity UNIQUE(reservation_id,id);
CREATE TABLE lumora.deliveries (
 id uuid PRIMARY KEY,
 reservation_id uuid NOT NULL UNIQUE REFERENCES lumora.reservations(id),
 method text NOT NULL CHECK(method IN ('DELIVERY','PICKUP')),
 address text CHECK(length(btrim(address)) BETWEEN 1 AND 2000),
 scheduled_at timestamptz CHECK(isfinite(scheduled_at)),
 created_by uuid NOT NULL REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 UNIQUE(reservation_id,id),
 CHECK((method='DELIVERY')=(address IS NOT NULL))
);
CREATE INDEX deliveries_actor_idx ON lumora.deliveries(created_by);
CREATE TABLE lumora.fulfillment_events (
 id uuid PRIMARY KEY,
 reservation_id uuid NOT NULL,
 delivery_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('PREPARED','READY','HANDED_OVER')),
 previous_status text NOT NULL,
 next_status text NOT NULL,
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 context jsonb NOT NULL CHECK(jsonb_typeof(context)='object' AND octet_length(context::text)<=12000),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(recorded_at)),
 FOREIGN KEY(reservation_id,delivery_id) REFERENCES lumora.deliveries(reservation_id,id),
 UNIQUE(reservation_id,delivery_id,id),
 CHECK((action='PREPARED' AND previous_status='CONFIRMED' AND next_status='PREPARING') OR
 (action='READY' AND previous_status='PREPARING' AND next_status='READY') OR
 (action='HANDED_OVER' AND previous_status IN ('CONFIRMED','PREPARING','READY') AND next_status='ON_RENT'))
);
CREATE INDEX fulfillment_events_history_idx ON lumora.fulfillment_events(reservation_id,recorded_at DESC,id DESC);
CREATE INDEX fulfillment_events_delivery_idx ON lumora.fulfillment_events(delivery_id);
CREATE INDEX fulfillment_events_actor_idx ON lumora.fulfillment_events(actor_id);
CREATE TABLE lumora.unit_movements (
 id uuid PRIMARY KEY,
 reservation_id uuid NOT NULL,
 delivery_id uuid NOT NULL,
 event_id uuid NOT NULL,
 reservation_unit_id uuid NOT NULL,
 movement_type text NOT NULL CHECK(movement_type='HANDOVER'),
 recipient text NOT NULL CHECK(length(btrim(recipient)) BETWEEN 1 AND 150),
 occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
 evidence_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 FOREIGN KEY(reservation_id,delivery_id,event_id) REFERENCES lumora.fulfillment_events(reservation_id,delivery_id,id),
 FOREIGN KEY(reservation_id,reservation_unit_id) REFERENCES lumora.reservation_units(reservation_id,id),
 UNIQUE(reservation_unit_id,movement_type)
);
CREATE INDEX unit_movements_event_idx ON lumora.unit_movements(event_id);
CREATE INDEX unit_movements_reservation_idx ON lumora.unit_movements(reservation_id,reservation_unit_id,occurred_at,id);
CREATE INDEX unit_movements_evidence_idx ON lumora.unit_movements(evidence_id);
CREATE INDEX unit_movements_actor_idx ON lumora.unit_movements(actor_id);
CREATE TABLE lumora.fulfillment_command_keys (
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 key_digest char(64) NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 reservation_id uuid NOT NULL REFERENCES lumora.reservations(id),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=16000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 PRIMARY KEY(actor_id,key_digest)
);
CREATE INDEX fulfillment_keys_reservation_idx ON lumora.fulfillment_command_keys(reservation_id);
CREATE FUNCTION lumora.guard_fulfillment_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Fulfillment history is immutable' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='deliveries' THEN
   IF NOT EXISTS(SELECT 1 FROM lumora.reservations r WHERE r.id=NEW.reservation_id AND r.fulfillment=NEW.method AND r.delivery_address IS NOT DISTINCT FROM NEW.address AND r.preferred_time IS NOT DISTINCT FROM NEW.scheduled_at)
   THEN RAISE EXCEPTION 'Fulfillment identity must match agreement' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='unit_movements' THEN
   IF NEW.occurred_at>clock_timestamp() OR NOT EXISTS(SELECT 1 FROM lumora.reservation_units u WHERE u.id=NEW.reservation_unit_id AND u.reservation_id=NEW.reservation_id AND u.allocation_state='HANDED_OVER' AND u.handed_over_at=NEW.occurred_at AND u.returned_at IS NULL)
   OR NOT EXISTS(SELECT 1 FROM lumora.fulfillment_events e WHERE e.id=NEW.event_id AND e.action='HANDED_OVER' AND e.actor_id=NEW.actor_id)
   OR NOT EXISTS(SELECT 1 FROM lumora.media_objects m WHERE m.id=NEW.evidence_id AND m.kind='EVIDENCE' AND NOT m.archived)
   THEN RAISE EXCEPTION 'Handover requires matching physical history and private evidence' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER delivery_history BEFORE INSERT OR UPDATE OR DELETE ON lumora.deliveries FOR EACH ROW EXECUTE FUNCTION lumora.guard_fulfillment_history();
CREATE TRIGGER fulfillment_event_history BEFORE UPDATE OR DELETE ON lumora.fulfillment_events FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();
CREATE TRIGGER unit_movement_history BEFORE INSERT OR UPDATE OR DELETE ON lumora.unit_movements FOR EACH ROW EXECUTE FUNCTION lumora.guard_fulfillment_history();
CREATE TRIGGER fulfillment_key_history BEFORE UPDATE OR DELETE ON lumora.fulfillment_command_keys FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.deliveries) OR EXISTS(SELECT 1 FROM lumora.fulfillment_events) OR EXISTS(SELECT 1 FROM lumora.unit_movements) OR EXISTS(SELECT 1 FROM lumora.fulfillment_command_keys)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units','media_objects','media_approvals',
 'business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits',
 'payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys','payment_review_resolutions','reservation_events','reservation_command_keys',
 'inventory_photos','return_items','deposits','deposit_movements','damage_claims','damage_receipts','deposit_command_keys','deliveries','fulfillment_events','unit_movements','fulfillment_command_keys'))
 THEN RAISE EXCEPTION 'Fulfillment rollback requires untouched history; use forward repair'; END IF;
END $$;
DROP TABLE lumora.fulfillment_command_keys;
DROP TABLE lumora.unit_movements;
DROP TABLE lumora.fulfillment_events;
DROP TABLE lumora.deliveries;
DROP FUNCTION lumora.guard_fulfillment_history();
ALTER TABLE lumora.reservation_units DROP CONSTRAINT reservation_unit_booking_identity;
