-- Up Migration
CREATE TABLE lumora.payment_reconciliation_tasks (
 reservation_id uuid PRIMARY KEY REFERENCES lumora.reservations(id),
 state text NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','RUNNING','DONE','REVIEW')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 8),
 next_run_at timestamptz DEFAULT clock_timestamp() CHECK(isfinite(next_run_at)),
 lease_token uuid, lease_until timestamptz CHECK(isfinite(lease_until)),
 last_reason text CHECK(last_reason IN ('RELEASED','CONFIRMED','VERIFIED_FUNDS','PROVIDER_UNAVAILABLE','MISMATCH','UNKNOWN_SESSION','PENDING','LOCAL_FAILURE','ATTEMPTS_EXHAUSTED','PHYSICAL_HISTORY','UNSUPPORTED_METHOD','CHANGED','ACTIVE_HOLD','NO_WORK')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(updated_at)),
 CHECK((state='RUNNING')=(lease_token IS NOT NULL)),
 CHECK((state='RUNNING')=(lease_until IS NOT NULL)),
 CHECK((state='WAITING')=(next_run_at IS NOT NULL)),
 CHECK(state<>'RUNNING' OR attempts>0)
);
CREATE INDEX payment_reconciliation_due_idx ON lumora.payment_reconciliation_tasks(next_run_at,reservation_id) WHERE state='WAITING';
CREATE INDEX payment_reconciliation_lease_idx ON lumora.payment_reconciliation_tasks(lease_until,reservation_id) WHERE state='RUNNING';
CREATE FUNCTION lumora.guard_reconciliation_task() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Reconciliation history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND (NEW.reservation_id IS DISTINCT FROM OLD.reservation_id OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.attempts<OLD.attempts)
 THEN RAISE EXCEPTION 'Reconciliation identity/retry history is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reconciliation_task_guard BEFORE UPDATE OR DELETE ON lumora.payment_reconciliation_tasks FOR EACH ROW EXECUTE FUNCTION lumora.guard_reconciliation_task();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.payment_reconciliation_tasks) OR EXISTS(SELECT 1 FROM lumora.payments)
 OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits','payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks'))
 THEN RAISE EXCEPTION 'Reconciliation rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP TABLE lumora.payment_reconciliation_tasks;
DROP FUNCTION lumora.guard_reconciliation_task();
