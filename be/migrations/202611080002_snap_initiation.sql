-- Up Migration
CREATE TABLE lumora.payment_initiations (
 payment_id uuid PRIMARY KEY REFERENCES lumora.payments(id),
 environment text NOT NULL DEFAULT 'sandbox' CHECK(environment='sandbox'),
 enabled_payments text[] NOT NULL CHECK(cardinality(enabled_payments) BETWEEN 1 AND 5 AND enabled_payments <@ ARRAY['bca_va','bni_va','bri_va','permata_va','echannel']::text[]),
 state text NOT NULL DEFAULT 'NEW' CHECK(state IN ('NEW','SENDING','READY','UNKNOWN','COMPENSATED')),
 dispatch_id uuid UNIQUE,
 sent_at timestamptz CHECK(isfinite(sent_at)),
 snap_token text CHECK(snap_token ~ '^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'),
 redirect_url text CHECK(redirect_url ~ '^https://app\.sandbox\.midtrans\.com/snap/v[234]/(redirection|vtweb)/[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'),
 failure_code text CHECK(failure_code IN ('NOT_SENT','REJECTED','UNKNOWN','STALE_RESERVATION')),
 next_check_at timestamptz CHECK(isfinite(next_check_at)),
 last_observation text CHECK(last_observation IN ('NOT_FOUND','MISMATCH','UNAVAILABLE','PENDING','PAID','TERMINAL')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 CHECK((dispatch_id IS NULL)=(sent_at IS NULL)),
 CHECK(state<>'NEW' OR dispatch_id IS NULL),
 CHECK(state='NEW' OR dispatch_id IS NOT NULL),
 CHECK((snap_token IS NULL)=(redirect_url IS NULL)),
 CHECK(state<>'READY' OR snap_token IS NOT NULL),
 CHECK(snap_token IS NULL OR state IN ('READY','UNKNOWN','COMPENSATED')),
 CHECK(state NOT IN ('SENDING','UNKNOWN') OR next_check_at IS NOT NULL)
);
CREATE INDEX payment_initiations_due_idx ON lumora.payment_initiations(next_check_at,payment_id) WHERE state IN ('SENDING','UNKNOWN');
CREATE FUNCTION lumora.guard_payment_initiation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Initiation history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.state<>'NEW' THEN RAISE EXCEPTION 'Initiations start unsent' USING ERRCODE='23514'; END IF;
   PERFORM id FROM lumora.payments WHERE id=NEW.payment_id AND source='MIDTRANS' AND command_scope='INITIAL_RENTAL_PAYMENT' AND status='PENDING' AND expires_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Snap initiation requires an initial pending provider attempt with expiry' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 IF ROW(NEW.payment_id,NEW.environment,NEW.enabled_payments,NEW.created_at) IS DISTINCT FROM ROW(OLD.payment_id,OLD.environment,OLD.enabled_payments,OLD.created_at)
 OR (OLD.dispatch_id IS NOT NULL AND ROW(NEW.dispatch_id,NEW.sent_at) IS DISTINCT FROM ROW(OLD.dispatch_id,OLD.sent_at))
 OR (OLD.snap_token IS NOT NULL AND ROW(NEW.snap_token,NEW.redirect_url) IS DISTINCT FROM ROW(OLD.snap_token,OLD.redirect_url))
 OR (OLD.state<>'NEW' AND NEW.state='NEW')
 OR (OLD.state='NEW' AND NEW.state NOT IN ('NEW','SENDING'))
 OR (OLD.state IN ('READY','COMPENSATED') AND ROW(NEW.state,NEW.snap_token,NEW.redirect_url) IS DISTINCT FROM ROW(OLD.state,OLD.snap_token,OLD.redirect_url))
 OR (OLD.state='UNKNOWN' AND NEW.state NOT IN ('UNKNOWN','COMPENSATED'))
 THEN RAISE EXCEPTION 'Initiation identity/send outcome cannot be rewritten' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_initiation_guard BEFORE INSERT OR UPDATE OR DELETE ON lumora.payment_initiations FOR EACH ROW EXECUTE FUNCTION lumora.guard_payment_initiation();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.payment_initiations) OR EXISTS(SELECT 1 FROM lumora.payments)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits','payments','payment_events','payment_refunds','payment_initiations'))
 THEN RAISE EXCEPTION 'Snap rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP TABLE lumora.payment_initiations;
DROP FUNCTION lumora.guard_payment_initiation();
