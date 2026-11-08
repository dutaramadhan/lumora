-- Up Migration
ALTER TABLE lumora.payments ADD COLUMN evidence_id uuid REFERENCES lumora.media_objects(id);
ALTER TABLE lumora.payments ADD COLUMN receipt_reason text CHECK(length(btrim(receipt_reason)) BETWEEN 1 AND 500);
ALTER TABLE lumora.payments ADD CONSTRAINT manual_evidence_only CHECK(source='MANUAL' OR (evidence_id IS NULL AND receipt_reason IS NULL));
ALTER TABLE lumora.payment_refunds ADD COLUMN evidence_id uuid REFERENCES lumora.media_objects(id);
ALTER TABLE lumora.payment_refunds ADD COLUMN verification_evidence_id uuid REFERENCES lumora.media_objects(id);
ALTER TABLE lumora.payment_refunds ADD COLUMN verified_by uuid REFERENCES lumora.users(id);
ALTER TABLE lumora.payment_refunds ADD CONSTRAINT refund_verifier_state CHECK((verified_by IS NULL AND verification_evidence_id IS NULL) OR status='VERIFIED');

CREATE TABLE lumora.financial_command_keys (
 scope text NOT NULL CHECK(scope IN ('REFUND_VERIFY','REFUND_CANCEL')),
 key_digest char(64) NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 refund_id uuid NOT NULL REFERENCES lumora.payment_refunds(id),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 reason text CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 PRIMARY KEY(scope,key_digest),
 CHECK(scope<>'REFUND_CANCEL' OR reason IS NOT NULL)
);
CREATE TRIGGER financial_command_key_immutable BEFORE UPDATE OR DELETE ON lumora.financial_command_keys FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();
CREATE FUNCTION lumora.guard_financial_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='payments' THEN
   IF ROW(NEW.evidence_id,NEW.receipt_reason) IS DISTINCT FROM ROW(OLD.evidence_id,OLD.receipt_reason)
   THEN RAISE EXCEPTION 'Receipt evidence is immutable' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_TABLE_NAME='payment_refunds' THEN
   IF NEW.evidence_id IS DISTINCT FROM OLD.evidence_id OR (OLD.verified_at IS NOT NULL AND ROW(NEW.verified_by,NEW.verification_evidence_id) IS DISTINCT FROM ROW(OLD.verified_by,OLD.verification_evidence_id))
   THEN RAISE EXCEPTION 'Refund evidence is immutable' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER manual_evidence_immutable BEFORE UPDATE ON lumora.payments FOR EACH ROW EXECUTE FUNCTION lumora.guard_financial_evidence();
CREATE TRIGGER refund_evidence_immutable BEFORE UPDATE ON lumora.payment_refunds FOR EACH ROW EXECUTE FUNCTION lumora.guard_financial_evidence();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.financial_command_keys) OR EXISTS(SELECT 1 FROM lumora.payments) OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units','media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations','customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits','payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys'))
 THEN RAISE EXCEPTION 'Manual finance rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP TABLE lumora.financial_command_keys;
DROP TRIGGER manual_evidence_immutable ON lumora.payments;
DROP TRIGGER refund_evidence_immutable ON lumora.payment_refunds;
DROP FUNCTION lumora.guard_financial_evidence();
ALTER TABLE lumora.payments DROP CONSTRAINT manual_evidence_only;
ALTER TABLE lumora.payments DROP COLUMN evidence_id;
ALTER TABLE lumora.payments DROP COLUMN receipt_reason;
ALTER TABLE lumora.payment_refunds DROP CONSTRAINT refund_verifier_state;
ALTER TABLE lumora.payment_refunds DROP COLUMN evidence_id;
ALTER TABLE lumora.payment_refunds DROP COLUMN verification_evidence_id;
ALTER TABLE lumora.payment_refunds DROP COLUMN verified_by;
