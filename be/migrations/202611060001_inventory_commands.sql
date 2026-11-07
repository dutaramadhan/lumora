-- Up Migration
ALTER TABLE lumora.inventory_units ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version>0);
ALTER TABLE lumora.inventory_units ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(updated_at));
ALTER TABLE lumora.maintenance_blocks ADD CONSTRAINT maintenance_unit_identity_key UNIQUE(product_id,unit_id,id);
CREATE TABLE lumora.inventory_events (
 id uuid PRIMARY KEY,
 product_id uuid NOT NULL,
 unit_id uuid NOT NULL,
 maintenance_id uuid,
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 action text NOT NULL CHECK(action IN ('CONDITION_CHANGED','MAINTENANCE_CREATED','MAINTENANCE_CANCELLED')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 before_state jsonb NOT NULL CHECK(jsonb_typeof(before_state)='object' AND octet_length(before_state::text)<=16000),
 after_state jsonb NOT NULL CHECK(jsonb_typeof(after_state)='object' AND octet_length(after_state::text)<=16000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 FOREIGN KEY(product_id,unit_id) REFERENCES lumora.inventory_units(product_id,id),
 FOREIGN KEY(product_id,unit_id,maintenance_id) REFERENCES lumora.maintenance_blocks(product_id,unit_id,id),
 CHECK((action='CONDITION_CHANGED')=(maintenance_id IS NULL))
);
CREATE INDEX inventory_events_history_idx ON lumora.inventory_events(unit_id,created_at DESC,id DESC);
CREATE INDEX inventory_events_actor_idx ON lumora.inventory_events(actor_id);
CREATE INDEX inventory_events_maintenance_idx ON lumora.inventory_events(maintenance_id) WHERE maintenance_id IS NOT NULL;
CREATE TABLE lumora.inventory_command_keys (
 command_scope text NOT NULL CHECK(length(command_scope) BETWEEN 1 AND 120),
 key_digest text NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest text NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 unit_id uuid NOT NULL REFERENCES lumora.inventory_units(id),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=16000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 PRIMARY KEY(command_scope,key_digest)
);
CREATE INDEX inventory_command_actor_idx ON lumora.inventory_command_keys(actor_id);
CREATE INDEX inventory_command_unit_idx ON lumora.inventory_command_keys(unit_id);
CREATE FUNCTION lumora.reject_inventory_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'Inventory command and event history is immutable';
END $$;
CREATE TRIGGER immutable_inventory_events BEFORE UPDATE OR DELETE ON lumora.inventory_events FOR EACH ROW EXECUTE FUNCTION lumora.reject_inventory_history_mutation();
CREATE TRIGGER immutable_inventory_keys BEFORE UPDATE OR DELETE ON lumora.inventory_command_keys FOR EACH ROW EXECUTE FUNCTION lumora.reject_inventory_history_mutation();
CREATE FUNCTION lumora.guard_maintenance_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Maintenance history cannot be deleted'; END IF;
 IF ROW(NEW.id,NEW.product_id,NEW.unit_id,NEW.start_date,NEW.end_date,NEW.reason,NEW.created_by,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.product_id,OLD.unit_id,OLD.start_date,OLD.end_date,OLD.reason,OLD.created_by,OLD.created_at)
 OR OLD.status<>'ACTIVE' OR NEW.status<>'CANCELLED' OR NEW.version<>OLD.version+1
 OR NEW.cancelled_at IS NULL OR NEW.cancelled_at<OLD.created_at
 THEN RAISE EXCEPTION 'Maintenance cancellation must preserve history and advance version'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER maintenance_history BEFORE UPDATE OR DELETE ON lumora.maintenance_blocks FOR EACH ROW EXECUTE FUNCTION lumora.guard_maintenance_history();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.inventory_events) OR EXISTS(SELECT 1 FROM lumora.inventory_command_keys)
 OR EXISTS(SELECT 1 FROM lumora.inventory_units WHERE version<>1)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.reservations)
 OR EXISTS(SELECT 1 FROM lumora.maintenance_blocks) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys'))
 THEN RAISE EXCEPTION 'Inventory rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP TRIGGER maintenance_history ON lumora.maintenance_blocks;
DROP FUNCTION lumora.guard_maintenance_history();
DROP TABLE lumora.inventory_command_keys;
DROP TABLE lumora.inventory_events;
DROP FUNCTION lumora.reject_inventory_history_mutation();
ALTER TABLE lumora.maintenance_blocks DROP CONSTRAINT maintenance_unit_identity_key;
ALTER TABLE lumora.inventory_units DROP COLUMN updated_at;
ALTER TABLE lumora.inventory_units DROP COLUMN version;
