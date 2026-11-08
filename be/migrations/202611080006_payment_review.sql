-- Up Migration
-- Append-only outcomes, not another receipt/refund ledger. No money is moved.
CREATE TABLE lumora.payment_review_resolutions (
 id uuid PRIMARY KEY,
 reservation_id uuid NOT NULL REFERENCES lumora.reservations(id),
 action text NOT NULL CHECK(action IN ('REFUND','REBOOK')),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 policy_reference text NOT NULL CHECK(length(btrim(policy_reference)) BETWEEN 1 AND 200),
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 200),
 evidence_id uuid REFERENCES lumora.media_objects(id),
 key_digest char(64) NOT NULL UNIQUE CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 before_digest char(64) NOT NULL CHECK(before_digest ~ '^[a-f0-9]{64}$'),
 after_digest char(64) NOT NULL CHECK(after_digest ~ '^[a-f0-9]{64}$'),
 context jsonb NOT NULL CHECK(jsonb_typeof(context)='object' AND octet_length(context::text)<=100000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at))
);
CREATE INDEX payment_review_history_idx ON lumora.payment_review_resolutions(reservation_id,created_at DESC,id DESC);
CREATE TRIGGER payment_review_immutable BEFORE UPDATE OR DELETE ON lumora.payment_review_resolutions
 FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.payment_review_resolutions)
 OR EXISTS(SELECT 1 FROM lumora.payments) OR EXISTS(SELECT 1 FROM lumora.reservations)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits','payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys','payment_review_resolutions'))
 THEN RAISE EXCEPTION 'Payment review history must be retained; use forward repair'; END IF;
END $$;
DROP TABLE lumora.payment_review_resolutions;
