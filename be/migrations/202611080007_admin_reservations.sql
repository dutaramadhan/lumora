-- Up Migration
-- Operational command receipts and history; no new money or mutable agreement.
CREATE TABLE lumora.reservation_events (
 id uuid PRIMARY KEY,
 reservation_id uuid NOT NULL REFERENCES lumora.reservations(id),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 action text NOT NULL CHECK(action IN ('MANUAL_CREATED','RESCHEDULED','CANCELLED','UNPAID_APPROVED')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 policy_reference text NOT NULL CHECK(length(btrim(policy_reference)) BETWEEN 1 AND 200),
 before_state jsonb NOT NULL CHECK(jsonb_typeof(before_state)='object' AND octet_length(before_state::text)<=16000),
 after_state jsonb NOT NULL CHECK(jsonb_typeof(after_state)='object' AND octet_length(after_state::text)<=16000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at))
);
CREATE INDEX reservation_events_history_idx ON lumora.reservation_events(reservation_id,created_at DESC,id DESC);
CREATE INDEX reservation_events_actor_idx ON lumora.reservation_events(actor_id);
CREATE TABLE lumora.reservation_command_keys (
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 key_digest char(64) NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 reservation_id uuid NOT NULL REFERENCES lumora.reservations(id),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=16000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 PRIMARY KEY(actor_id,key_digest)
);
CREATE INDEX reservation_command_reservation_idx ON lumora.reservation_command_keys(reservation_id);
CREATE TRIGGER reservation_event_immutable BEFORE UPDATE OR DELETE ON lumora.reservation_events
 FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();
CREATE TRIGGER reservation_command_immutable BEFORE UPDATE OR DELETE ON lumora.reservation_command_keys
 FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.reservation_events) OR EXISTS(SELECT 1 FROM lumora.reservation_command_keys)
 OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.users)
 OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits',
 'payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys','payment_review_resolutions','reservation_events','reservation_command_keys'))
 THEN RAISE EXCEPTION 'Admin reservation rollback requires untouched history; use forward repair'; END IF;
END $$;
DROP TABLE lumora.reservation_command_keys;
DROP TABLE lumora.reservation_events;
