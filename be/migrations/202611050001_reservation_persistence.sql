-- Up Migration
-- Persistence only. Product-first locking and overlap/eligibility queries are #29.
ALTER TABLE lumora.inventory_units ADD CONSTRAINT inventory_units_product_identity_key UNIQUE(product_id,id);

CREATE TABLE lumora.customers (
 id uuid PRIMARY KEY,
 full_name text NOT NULL CHECK(length(btrim(full_name)) BETWEEN 1 AND 150),
 whatsapp_normalized text NOT NULL UNIQUE CHECK(whatsapp_normalized ~ '^\+[1-9][0-9]{1,14}$'),
 email text CHECK(email IS NULL OR (length(email) BETWEEN 3 AND 254 AND email=btrim(email))),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(updated_at))
);

-- Snapshot scalars stay canonical strings in JSON, with BIGINT range validation.
-- Version 2/package snapshots require an explicit forward migration, not spare guessed fields.
CREATE FUNCTION lumora.valid_reservation_pricing(value jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE field text; amount text;
BEGIN
 IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR octet_length(value::text)>30000
 OR NOT value ?& ARRAY['schema_version','configuration_version','terms_version','currency',
 'rental_start','rental_end','rental_days','quantity','fulfillment','payment_choice',
 'rental_subtotal','delivery_fee','adjustment','rental_total','dp_percent','dp_due',
 'initial_payment','remaining_after_initial_payment','deposit_expected']
 OR value->>'schema_version' IS DISTINCT FROM '1' OR jsonb_typeof(value->'schema_version') IS DISTINCT FROM 'number'
 OR value->>'currency' IS DISTINCT FROM 'IDR'
 OR ((value->>'payment_choice') IN ('DP','FULL')) IS DISTINCT FROM true
 OR jsonb_typeof(value->'dp_percent') IS DISTINCT FROM 'number'
 OR value->>'dp_percent' !~ '^([1-9][0-9]?|100)$'
 OR jsonb_typeof(value->'fulfillment') IS DISTINCT FROM 'object'
 THEN RETURN false; END IF;
 FOREACH field IN ARRAY ARRAY['rental_subtotal','delivery_fee','adjustment','rental_total','dp_due','initial_payment','remaining_after_initial_payment','deposit_expected'] LOOP
  amount := value->>field;
  IF jsonb_typeof(value->field) IS DISTINCT FROM 'string' OR amount !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$'
   OR (field<>'adjustment' AND left(amount,1)='-') THEN RETURN false; END IF;
  PERFORM amount::bigint;
 END LOOP;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;

CREATE TABLE lumora.reservations (
 id uuid PRIMARY KEY,
 code text NOT NULL UNIQUE CHECK(length(btrim(code)) BETWEEN 1 AND 64 AND code=btrim(code)),
 product_id uuid NOT NULL REFERENCES lumora.products(id),
 customer_id uuid NOT NULL REFERENCES lumora.customers(id),
 -- A later customer profile edit must not change historical lookup/contact proof.
 customer_name_snapshot text NOT NULL CHECK(length(btrim(customer_name_snapshot)) BETWEEN 1 AND 150),
 customer_whatsapp_snapshot text NOT NULL CHECK(customer_whatsapp_snapshot ~ '^\+[1-9][0-9]{1,14}$'),
 customer_email_snapshot text CHECK(customer_email_snapshot IS NULL OR length(customer_email_snapshot) BETWEEN 3 AND 254),
 rental_start date NOT NULL,
 rental_end date NOT NULL,
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 2),
 status text NOT NULL CHECK(status IN ('AWAITING_PAYMENT','CONFIRMED','PREPARING','READY','ON_RENT','RETURNED','COMPLETED','EXPIRED','CANCELLED')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(updated_at)),
 hold_expires_at timestamptz CHECK(isfinite(hold_expires_at)),
 event_date date NOT NULL CHECK(event_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
 fulfillment text NOT NULL CHECK(fulfillment IN ('DELIVERY','PICKUP')),
 delivery_address text CHECK(delivery_address IS NULL OR length(btrim(delivery_address)) BETWEEN 1 AND 2000),
 preferred_time timestamptz CHECK(isfinite(preferred_time)),
 notes text CHECK(notes IS NULL OR length(notes)<=2500),
 configuration_version uuid NOT NULL,
 adjustment_authorization_id uuid REFERENCES lumora.quote_adjustment_authorizations(id),
 pricing_snapshot jsonb NOT NULL CHECK(lumora.valid_reservation_pricing(pricing_snapshot) IS TRUE),
 policy_snapshot jsonb NOT NULL CHECK((jsonb_typeof(policy_snapshot)='object' AND octet_length(policy_snapshot::text)<=30000
   AND policy_snapshot ?& ARRAY['schema_version','configuration_version','terms_version','terms']
   AND policy_snapshot->>'schema_version'='1' AND jsonb_typeof(policy_snapshot->'schema_version')='number'
   AND jsonb_typeof(policy_snapshot->'terms')='object') IS TRUE),
 rental_total bigint GENERATED ALWAYS AS ((pricing_snapshot->>'rental_total')::bigint) STORED CHECK(rental_total>0),
 dp_due bigint GENERATED ALWAYS AS ((pricing_snapshot->>'dp_due')::bigint) STORED CHECK(dp_due>0 AND dp_due<=rental_total),
 deposit_expected bigint GENERATED ALWAYS AS ((pricing_snapshot->>'deposit_expected')::bigint) STORED CHECK(deposit_expected>=0),
 UNIQUE(product_id,id),
 FOREIGN KEY(product_id,configuration_version) REFERENCES lumora.business_config_approvals(product_id,revision_id),
 CHECK(rental_start>=DATE '0001-01-01' AND rental_end<=DATE '9999-12-31' AND rental_start<rental_end),
 CHECK(status<>'AWAITING_PAYMENT' OR hold_expires_at IS NOT NULL),
 CHECK(hold_expires_at IS NULL OR hold_expires_at=created_at+interval '30 minutes'),
 CHECK(fulfillment<>'DELIVERY' OR (delivery_address IS NOT NULL AND preferred_time IS NOT NULL)),
 CHECK(((pricing_snapshot->>'configuration_version')=configuration_version::text
   AND pricing_snapshot->>'terms_version'=configuration_version::text
   AND policy_snapshot->>'configuration_version'=configuration_version::text
   AND policy_snapshot->>'terms_version'=configuration_version::text) IS TRUE),
 CHECK(((pricing_snapshot->>'adjustment')::bigint=0)=(adjustment_authorization_id IS NULL))
);
CREATE INDEX reservations_customer_idx ON lumora.reservations(customer_id,created_at DESC,id DESC);
CREATE INDEX reservations_product_period_idx ON lumora.reservations(product_id,rental_start,rental_end,status);
CREATE INDEX reservations_hold_expiry_idx ON lumora.reservations(hold_expires_at,id) WHERE status='AWAITING_PAYMENT';
CREATE INDEX reservations_configuration_idx ON lumora.reservations(configuration_version);
CREATE INDEX reservations_adjustment_idx ON lumora.reservations(adjustment_authorization_id) WHERE adjustment_authorization_id IS NOT NULL;

CREATE TABLE lumora.reservation_units (
 id uuid PRIMARY KEY,
 product_id uuid NOT NULL,
 reservation_id uuid NOT NULL,
 unit_id uuid NOT NULL,
 allocation_state text NOT NULL CHECK(allocation_state IN ('HELD','RESERVED','HANDED_OVER','RETURNED_PENDING_INSPECTION','CLEARED','RELEASED')),
 handed_over_at timestamptz CHECK(isfinite(handed_over_at)),
 returned_at timestamptz CHECK(isfinite(returned_at)),
 inspection_cleared_at timestamptz CHECK(isfinite(inspection_cleared_at)),
 UNIQUE(reservation_id,unit_id),
 FOREIGN KEY(product_id,reservation_id) REFERENCES lumora.reservations(product_id,id),
 FOREIGN KEY(product_id,unit_id) REFERENCES lumora.inventory_units(product_id,id),
 CHECK(returned_at IS NULL OR (handed_over_at IS NOT NULL AND returned_at>=handed_over_at)),
 CHECK(inspection_cleared_at IS NULL OR (returned_at IS NOT NULL AND inspection_cleared_at>=returned_at)),
 CHECK(allocation_state NOT IN ('HELD','RESERVED') OR handed_over_at IS NULL),
 CHECK(allocation_state<>'HANDED_OVER' OR (handed_over_at IS NOT NULL AND returned_at IS NULL)),
 CHECK(allocation_state<>'RETURNED_PENDING_INSPECTION' OR (returned_at IS NOT NULL AND inspection_cleared_at IS NULL)),
 CHECK(allocation_state<>'CLEARED' OR inspection_cleared_at IS NOT NULL),
 CHECK(allocation_state<>'RELEASED' OR handed_over_at IS NULL OR inspection_cleared_at IS NOT NULL)
);
CREATE INDEX reservation_units_unit_reservation_idx ON lumora.reservation_units(unit_id,reservation_id);
CREATE INDEX reservation_units_reservation_idx ON lumora.reservation_units(reservation_id);

CREATE TABLE lumora.maintenance_blocks (
 id uuid PRIMARY KEY,
 product_id uuid NOT NULL,
 unit_id uuid NOT NULL,
 start_date date NOT NULL,
 end_date date NOT NULL,
 status text NOT NULL CHECK(status IN ('ACTIVE','CANCELLED')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_by uuid NOT NULL REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 cancelled_at timestamptz CHECK(isfinite(cancelled_at)),
 FOREIGN KEY(product_id,unit_id) REFERENCES lumora.inventory_units(product_id,id),
 CHECK(start_date>=DATE '0001-01-01' AND end_date<=DATE '9999-12-31' AND start_date<end_date),
 CHECK((status='CANCELLED')=(cancelled_at IS NOT NULL))
);
CREATE INDEX maintenance_unit_period_idx ON lumora.maintenance_blocks(unit_id,start_date,end_date) WHERE status='ACTIVE';
CREATE INDEX maintenance_product_idx ON lumora.maintenance_blocks(product_id);
CREATE INDEX maintenance_actor_idx ON lumora.maintenance_blocks(created_by);

CREATE TABLE lumora.checkout_idempotency_keys (
 command_scope text NOT NULL CHECK(command_scope ~ '^[a-z][a-z0-9_-]{0,79}$'),
 key_digest text NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest text NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 reservation_id uuid NOT NULL REFERENCES lumora.reservations(id) DEFERRABLE INITIALLY DEFERRED,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 PRIMARY KEY(command_scope,key_digest)
);
CREATE INDEX checkout_idempotency_reservation_idx ON lumora.checkout_idempotency_keys(reservation_id);

CREATE FUNCTION lumora.guard_reservation_agreement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Reservation history cannot be deleted'; END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.id,NEW.code,NEW.product_id,NEW.customer_id,NEW.customer_name_snapshot,NEW.customer_whatsapp_snapshot,NEW.customer_email_snapshot,
    NEW.created_at,NEW.hold_expires_at,NEW.configuration_version,NEW.adjustment_authorization_id,NEW.pricing_snapshot,NEW.policy_snapshot)
   IS DISTINCT FROM ROW(OLD.id,OLD.code,OLD.product_id,OLD.customer_id,OLD.customer_name_snapshot,OLD.customer_whatsapp_snapshot,OLD.customer_email_snapshot,
    OLD.created_at,OLD.hold_expires_at,OLD.configuration_version,OLD.adjustment_authorization_id,OLD.pricing_snapshot,OLD.policy_snapshot)
  THEN RAISE EXCEPTION 'Reservation agreement is immutable'; END IF;
 ELSE
  -- Check the initial quote dates/count only on INSERT. Rescheduling must retain the original agreement.
  IF NOT EXISTS(SELECT 1 FROM lumora.customers c WHERE c.id=NEW.customer_id AND c.whatsapp_normalized=NEW.customer_whatsapp_snapshot)
   THEN RAISE EXCEPTION 'Initial booking contact must match customer identity'; END IF;
  IF (NEW.pricing_snapshot->>'rental_start'=to_char(NEW.rental_start,'YYYY-MM-DD')
     AND NEW.pricing_snapshot->>'rental_end'=to_char(NEW.rental_end,'YYYY-MM-DD')
     AND NEW.pricing_snapshot->>'quantity'=NEW.quantity::text
     AND jsonb_typeof(NEW.pricing_snapshot->'quantity')='number'
     AND NEW.pricing_snapshot->>'rental_days'=(NEW.rental_end-NEW.rental_start)::text
     AND jsonb_typeof(NEW.pricing_snapshot->'rental_days')='number'
     AND NEW.pricing_snapshot->'fulfillment'->>'method'=NEW.fulfillment) IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'Initial reservation and quote must agree'; END IF;
  IF NOT EXISTS(SELECT 1 FROM lumora.business_config_revisions r WHERE r.id=NEW.configuration_version
    AND r.product_id=NEW.product_id AND r.sealed AND NEW.policy_snapshot->'terms'=r.terms)
   THEN RAISE EXCEPTION 'Policy snapshot must match sealed configuration terms'; END IF;
  IF NEW.adjustment_authorization_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM lumora.quote_adjustment_authorizations a WHERE a.id=NEW.adjustment_authorization_id
    AND a.revision_id=NEW.configuration_version AND a.snapshot=NEW.pricing_snapshot)
   THEN RAISE EXCEPTION 'Adjustment authorization must match agreement'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reservation_agreement BEFORE INSERT OR UPDATE OR DELETE ON lumora.reservations FOR EACH ROW EXECUTE FUNCTION lumora.guard_reservation_agreement();

-- Child mutations serialize on their reservation before the commit-time count check.
-- This is not the product lock/overlap service and cannot prove availability.
CREATE FUNCTION lumora.check_reservation_unit_count() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; expected integer; current_status text; actual bigint;
BEGIN
 IF TG_TABLE_NAME='reservations' THEN target := NEW.id;
 ELSIF TG_OP='DELETE' THEN target := OLD.reservation_id;
 ELSE target := NEW.reservation_id; END IF;
 SELECT quantity,status INTO expected,current_status FROM lumora.reservations WHERE id=target FOR NO KEY UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT count(*) INTO actual FROM lumora.reservation_units WHERE reservation_id=target;
 IF actual<>expected THEN RAISE EXCEPTION 'Reservation must retain exactly its requested unit count'; END IF;
 IF current_status IN ('CANCELLED','EXPIRED') AND EXISTS(SELECT 1 FROM lumora.reservation_units
   WHERE reservation_id=target AND allocation_state NOT IN ('CLEARED','RELEASED'))
  THEN RAISE EXCEPTION 'Terminal reservation cannot retain live allocation'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER reservation_unit_count AFTER INSERT OR UPDATE ON lumora.reservations
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumora.check_reservation_unit_count();
CREATE CONSTRAINT TRIGGER reservation_unit_count AFTER INSERT OR UPDATE OR DELETE ON lumora.reservation_units
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumora.check_reservation_unit_count();

CREATE FUNCTION lumora.guard_reservation_unit_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.handed_over_at IS NOT NULL THEN RAISE EXCEPTION 'Physical unit history cannot be deleted'; END IF;
  RETURN OLD;
 END IF;
 IF ROW(NEW.id,NEW.product_id,NEW.reservation_id) IS DISTINCT FROM ROW(OLD.id,OLD.product_id,OLD.reservation_id)
  OR (OLD.handed_over_at IS NOT NULL AND (NEW.unit_id IS DISTINCT FROM OLD.unit_id OR NEW.handed_over_at IS DISTINCT FROM OLD.handed_over_at))
  OR (OLD.returned_at IS NOT NULL AND NEW.returned_at IS DISTINCT FROM OLD.returned_at)
  OR (OLD.inspection_cleared_at IS NOT NULL AND NEW.inspection_cleared_at IS DISTINCT FROM OLD.inspection_cleared_at)
 THEN RAISE EXCEPTION 'Physical unit identity and recorded events are immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reservation_unit_history BEFORE UPDATE OR DELETE ON lumora.reservation_units FOR EACH ROW EXECUTE FUNCTION lumora.guard_reservation_unit_history();
CREATE FUNCTION lumora.reject_idempotency_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'Idempotency history is immutable; retention requires an explicit workflow';
END $$;
CREATE TRIGGER immutable_checkout_idempotency BEFORE UPDATE OR DELETE ON lumora.checkout_idempotency_keys FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();

-- Down Migration
-- Destructive rollback is restricted to untouched foundation; populated installs use forward repair.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.customers) OR EXISTS(SELECT 1 FROM lumora.reservations)
 OR EXISTS(SELECT 1 FROM lumora.reservation_units) OR EXISTS(SELECT 1 FROM lumora.maintenance_blocks)
 OR EXISTS(SELECT 1 FROM lumora.checkout_idempotency_keys) OR EXISTS(SELECT 1 FROM lumora.users)
 OR EXISTS(SELECT 1 FROM lumora.admin_sessions) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM lumora.login_rate_limits) OR EXISTS(SELECT 1 FROM lumora.product_content_revisions)
 OR EXISTS(SELECT 1 FROM lumora.product_publications) OR EXISTS(SELECT 1 FROM lumora.media_objects)
 OR EXISTS(SELECT 1 FROM lumora.media_approvals) OR EXISTS(SELECT 1 FROM lumora.business_config_revisions)
 OR EXISTS(SELECT 1 FROM lumora.business_config_approvals) OR EXISTS(SELECT 1 FROM lumora.quote_adjustment_authorizations)
 OR EXISTS(SELECT 1 FROM lumora.products WHERE version<>1 OR draft_revision_id IS NOT NULL OR published_revision_id IS NOT NULL)
 OR EXISTS(SELECT 1 FROM lumora.inventory_units WHERE is_active OR condition IS NOT NULL)
 OR EXISTS(SELECT 1 FROM lumora.business_config_state WHERE version<>1 OR draft_id IS NOT NULL OR published_id IS NOT NULL)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys'))
 THEN RAISE EXCEPTION 'Reservation rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP TABLE lumora.checkout_idempotency_keys;
DROP TABLE lumora.maintenance_blocks;
DROP TABLE lumora.reservation_units;
DROP TABLE lumora.reservations;
DROP TABLE lumora.customers;
ALTER TABLE lumora.inventory_units DROP CONSTRAINT inventory_units_product_identity_key;
DROP FUNCTION lumora.reject_idempotency_mutation();
DROP FUNCTION lumora.guard_reservation_unit_history();
DROP FUNCTION lumora.check_reservation_unit_count();
DROP FUNCTION lumora.guard_reservation_agreement();
DROP FUNCTION lumora.valid_reservation_pricing(jsonb);
