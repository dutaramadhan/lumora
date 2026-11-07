-- Up Migration
CREATE TABLE lumora.booking_sessions (
 token_hash char(64) PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 reservation_id uuid NOT NULL REFERENCES lumora.reservations(id),
 csrf_token char(64) NOT NULL CHECK(csrf_token ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL CHECK(isfinite(created_at)),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at) AND expires_at=created_at+interval '15 minutes'),
 revoked_at timestamptz CHECK(isfinite(revoked_at) AND revoked_at>=created_at)
);
CREATE INDEX booking_sessions_reservation_idx ON lumora.booking_sessions(reservation_id);
CREATE INDEX booking_sessions_expiry_idx ON lumora.booking_sessions(expires_at);
CREATE TABLE lumora.booking_lookup_limits (
 bucket_hash char(64) PRIMARY KEY CHECK(bucket_hash ~ '^[a-f0-9]{64}$'),
 window_started_at timestamptz NOT NULL CHECK(isfinite(window_started_at)),
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 21)
);
CREATE INDEX booking_lookup_window_idx ON lumora.booking_lookup_limits(window_started_at);
CREATE FUNCTION lumora.guard_booking_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF ROW(NEW.token_hash,NEW.reservation_id,NEW.csrf_token,NEW.created_at,NEW.expires_at)
   IS DISTINCT FROM ROW(OLD.token_hash,OLD.reservation_id,OLD.csrf_token,OLD.created_at,OLD.expires_at)
 OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
 THEN RAISE EXCEPTION 'Booking session scope/lifetime is immutable and revocation cannot be reversed'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER booking_session_scope BEFORE UPDATE ON lumora.booking_sessions FOR EACH ROW EXECUTE FUNCTION lumora.guard_booking_session();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.booking_sessions) OR EXISTS(SELECT 1 FROM lumora.booking_lookup_limits)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.reservations)
 OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits'))
 THEN RAISE EXCEPTION 'Booking access rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP TABLE lumora.booking_lookup_limits;
DROP TABLE lumora.booking_sessions;
DROP FUNCTION lumora.guard_booking_session();
