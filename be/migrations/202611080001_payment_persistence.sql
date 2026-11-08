-- Up Migration
CREATE TABLE lumora.payments (
 id uuid PRIMARY KEY,
 reservation_id uuid NOT NULL REFERENCES lumora.reservations(id),
 source text NOT NULL CHECK(source IN ('MIDTRANS','MANUAL')),
 kind text NOT NULL CHECK(kind IN ('DP','FULL','FINAL')),
 amount bigint NOT NULL CHECK(amount>0),
 currency text NOT NULL DEFAULT 'IDR' CHECK(currency='IDR'),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PAID','FAILED','EXPIRED','CANCELLED','PAID_NEEDS_REVIEW')),
 command_scope text NOT NULL CHECK(command_scope IN ('INITIAL_RENTAL_PAYMENT','FINAL_RENTAL_PAYMENT','MANUAL_RENTAL_PAYMENT')),
 key_digest char(64) NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 provider_order_id text UNIQUE CHECK(provider_order_id ~ '^[A-Za-z0-9._~-]{1,50}$'),
 provider_transaction_id text UNIQUE CHECK(length(btrim(provider_transaction_id)) BETWEEN 1 AND 256),
 merchant_id text CHECK(length(btrim(merchant_id)) BETWEEN 1 AND 128),
 method text CHECK(length(btrim(method)) BETWEEN 1 AND 40),
 reference text CHECK(length(btrim(reference)) BETWEEN 1 AND 200),
 created_by uuid REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 expires_at timestamptz CHECK(isfinite(expires_at) AND expires_at>created_at),
 received_at timestamptz CHECK(isfinite(received_at)),
 verified_at timestamptz CHECK(isfinite(verified_at) AND verified_at>=created_at),
 verification_reference text CHECK(length(btrim(verification_reference)) BETWEEN 1 AND 200),
 UNIQUE(command_scope,key_digest),
 CHECK((source='MIDTRANS' AND provider_order_id IS NOT NULL AND merchant_id IS NOT NULL
   AND ((kind IN ('DP','FULL') AND command_scope='INITIAL_RENTAL_PAYMENT') OR (kind='FINAL' AND command_scope='FINAL_RENTAL_PAYMENT')))
   OR (source='MANUAL' AND command_scope='MANUAL_RENTAL_PAYMENT' AND provider_order_id IS NULL AND provider_transaction_id IS NULL AND merchant_id IS NULL
   AND created_by IS NOT NULL AND method IS NOT NULL AND reference IS NOT NULL AND received_at IS NOT NULL)),
 CHECK((status IN ('PAID','PAID_NEEDS_REVIEW'))=(verified_at IS NOT NULL)),
 CHECK(status NOT IN ('PAID','PAID_NEEDS_REVIEW') OR (received_at IS NOT NULL AND verification_reference IS NOT NULL
   AND (source='MANUAL' OR provider_transaction_id IS NOT NULL)))
);
CREATE INDEX payments_reservation_idx ON lumora.payments(reservation_id,created_at,id);
CREATE INDEX payments_pending_idx ON lumora.payments(expires_at,id) WHERE status='PENDING';

CREATE TABLE lumora.payment_events (
 id uuid PRIMARY KEY,
 payment_id uuid NOT NULL REFERENCES lumora.payments(id),
 event_digest char(64) NOT NULL CHECK(event_digest ~ '^[a-f0-9]{64}$'),
 source text NOT NULL CHECK(source IN ('CREATE','WEBHOOK','RECONCILIATION','MANUAL','REFUND','REVIEW')),
 outcome text NOT NULL CHECK(outcome IN ('RECEIVED','VERIFIED','IGNORED','REJECTED','AMBIGUOUS','FAILED')),
 reason_code text NOT NULL CHECK(reason_code IN ('ATTEMPT_CREATED','VERIFIED_PAYMENT','PROVIDER_FAILURE','VERIFICATION_FAILED','MISMATCH','DUPLICATE','OUT_OF_ORDER','REFUND_RECORDED','REVIEW_REQUIRED','MANUAL_RECORDED','UNSUPPORTED_STATE')),
 provider_status text CHECK(provider_status IN ('authorize','pending','capture','settlement','deny','cancel','expire','failure','refund','partial_refund')),
 status_code text CHECK(status_code ~ '^[0-9]{3}$'),
 fraud_status text CHECK(fraud_status IN ('accept','deny','challenge')),
 actor_id uuid REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 UNIQUE(payment_id,event_digest),
 CHECK(source<>'MANUAL' OR actor_id IS NOT NULL)
);
CREATE INDEX payment_events_history_idx ON lumora.payment_events(payment_id,created_at,id);

CREATE TABLE lumora.payment_refunds (
 id uuid PRIMARY KEY,
 payment_id uuid NOT NULL REFERENCES lumora.payments(id),
 amount bigint NOT NULL CHECK(amount>0),
 source text NOT NULL CHECK(source IN ('MIDTRANS','MANUAL')),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','VERIFIED','FAILED','CANCELLED')),
 key_digest char(64) NOT NULL UNIQUE CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 requested_by uuid NOT NULL REFERENCES lumora.users(id),
 approved_by uuid NOT NULL REFERENCES lumora.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 method text CHECK(length(btrim(method)) BETWEEN 1 AND 40),
 reference text CHECK(length(btrim(reference)) BETWEEN 1 AND 200),
 provider_refund_id text UNIQUE CHECK(length(btrim(provider_refund_id)) BETWEEN 1 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 refunded_at timestamptz CHECK(isfinite(refunded_at)),
 verified_at timestamptz CHECK(isfinite(verified_at) AND verified_at>=created_at),
 verification_reference text CHECK(length(btrim(verification_reference)) BETWEEN 1 AND 200),
 CHECK((status='VERIFIED')=(verified_at IS NOT NULL)),
 CHECK(source<>'MANUAL' OR (method IS NOT NULL AND reference IS NOT NULL AND provider_refund_id IS NULL)),
 CHECK(status<>'VERIFIED' OR (refunded_at IS NOT NULL AND verification_reference IS NOT NULL AND (source='MANUAL' OR provider_refund_id IS NOT NULL)))
);
CREATE INDEX payment_refunds_payment_idx ON lumora.payment_refunds(payment_id,status,id);

CREATE FUNCTION lumora.guard_payment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Payment history cannot be deleted' USING ERRCODE='23514'; END IF;
 -- Writers must already lock Reservation before Payment. Trigger locking also
 -- serializes inserts; privileged unordered updates can deadlock and must abort.
 PERFORM id FROM lumora.reservations WHERE id=NEW.reservation_id FOR UPDATE;
 IF TG_OP='INSERT' THEN
   IF NEW.status<>'PENDING' THEN RAISE EXCEPTION 'New attempts start pending' USING ERRCODE='23514'; END IF;
 ELSE
   IF ROW(NEW.id,NEW.reservation_id,NEW.source,NEW.kind,NEW.amount,NEW.currency,NEW.command_scope,NEW.key_digest,NEW.request_digest,NEW.provider_order_id,NEW.merchant_id,NEW.reference,NEW.created_by,NEW.created_at,NEW.expires_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.reservation_id,OLD.source,OLD.kind,OLD.amount,OLD.currency,OLD.command_scope,OLD.key_digest,OLD.request_digest,OLD.provider_order_id,OLD.merchant_id,OLD.reference,OLD.created_by,OLD.created_at,OLD.expires_at)
     OR (OLD.method IS NOT NULL AND NEW.method IS DISTINCT FROM OLD.method)
     OR (OLD.provider_transaction_id IS NOT NULL AND NEW.provider_transaction_id IS DISTINCT FROM OLD.provider_transaction_id)
     OR (OLD.received_at IS NOT NULL AND NEW.received_at IS DISTINCT FROM OLD.received_at)
     OR (OLD.verified_at IS NOT NULL AND NEW.verified_at IS DISTINCT FROM OLD.verified_at)
     OR (OLD.verification_reference IS NOT NULL AND NEW.verification_reference IS DISTINCT FROM OLD.verification_reference)
   THEN RAISE EXCEPTION 'Payment identity and receipt evidence are immutable' USING ERRCODE='23514'; END IF;
   IF (OLD.status IN ('PAID','PAID_NEEDS_REVIEW') AND NEW.status NOT IN ('PAID','PAID_NEEDS_REVIEW'))
     OR (OLD.status IN ('FAILED','EXPIRED','CANCELLED') AND NEW.status NOT IN (OLD.status,'PAID_NEEDS_REVIEW'))
   THEN RAISE EXCEPTION 'Payment transition would regress or conceal late funds' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_guard BEFORE INSERT OR UPDATE OR DELETE ON lumora.payments FOR EACH ROW EXECUTE FUNCTION lumora.guard_payment();

CREATE FUNCTION lumora.guard_payment_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target lumora.payments%ROWTYPE; refunded numeric; booking uuid;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Refund history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND (ROW(NEW.id,NEW.payment_id,NEW.amount,NEW.source,NEW.key_digest,NEW.request_digest,NEW.requested_by,NEW.approved_by,NEW.reason,NEW.method,NEW.reference,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.payment_id,OLD.amount,OLD.source,OLD.key_digest,OLD.request_digest,OLD.requested_by,OLD.approved_by,OLD.reason,OLD.method,OLD.reference,OLD.created_at)
   OR (OLD.provider_refund_id IS NOT NULL AND NEW.provider_refund_id IS DISTINCT FROM OLD.provider_refund_id)
   OR (OLD.verified_at IS NOT NULL AND ROW(NEW.status,NEW.verified_at,NEW.refunded_at,NEW.verification_reference) IS DISTINCT FROM ROW(OLD.status,OLD.verified_at,OLD.refunded_at,OLD.verification_reference)))
 THEN RAISE EXCEPTION 'Refund identity and verified evidence are immutable' USING ERRCODE='23514'; END IF;
 SELECT reservation_id INTO booking FROM lumora.payments WHERE id=NEW.payment_id;
 PERFORM id FROM lumora.reservations WHERE id=booking FOR UPDATE;
 SELECT * INTO target FROM lumora.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Refund payment not found' USING ERRCODE='23503'; END IF;
 IF target.status NOT IN ('PAID','PAID_NEEDS_REVIEW') OR NEW.amount>target.amount OR (NEW.source='MIDTRANS' AND target.source<>'MIDTRANS')
 THEN RAISE EXCEPTION 'Refund requires a verified compatible receipt' USING ERRCODE='23514'; END IF;
 IF NEW.status='VERIFIED' THEN
   SELECT coalesce(sum(amount),0) INTO refunded FROM lumora.payment_refunds WHERE payment_id=NEW.payment_id AND status='VERIFIED' AND id<>NEW.id;
   IF refunded+NEW.amount>target.amount THEN RAISE EXCEPTION 'Verified refunds exceed received amount' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_refund_guard BEFORE INSERT OR UPDATE OR DELETE ON lumora.payment_refunds FOR EACH ROW EXECUTE FUNCTION lumora.guard_payment_refund();
CREATE TRIGGER payment_event_immutable BEFORE UPDATE OR DELETE ON lumora.payment_events FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();

CREATE VIEW lumora.payment_totals AS
 SELECT p.id,p.reservation_id,p.source,p.kind,p.status,p.amount,
   CASE WHEN p.status IN ('PAID','PAID_NEEDS_REVIEW') THEN p.amount ELSE 0 END AS verified_received,
   coalesce(f.total,0) AS verified_refunded,
   CASE WHEN p.status='PAID' THEN p.amount-coalesce(f.total,0) ELSE 0 END AS net_rental_credit,
   CASE WHEN p.status='PAID_NEEDS_REVIEW' THEN p.amount-coalesce(f.total,0) ELSE 0 END AS unresolved_received_funds,
   CASE WHEN coalesce(f.total,0)=0 THEN 'NONE' WHEN f.total=p.amount THEN 'REFUNDED' ELSE 'PARTIALLY_REFUNDED' END AS refund_state
 FROM lumora.payments p LEFT JOIN (SELECT payment_id,sum(amount) total FROM lumora.payment_refunds WHERE status='VERIFIED' GROUP BY payment_id) f ON f.payment_id=p.id;

CREATE VIEW lumora.reservation_payment_totals AS
 SELECT r.id AS reservation_id,r.rental_total,
   coalesce(sum(p.verified_received),0) AS gross_verified_received,
   coalesce(sum(p.verified_refunded),0) AS verified_refunds,
   coalesce(sum(p.net_rental_credit),0) AS net_paid,
   greatest(r.rental_total-coalesce(sum(p.net_rental_credit),0),0) AS outstanding,
   greatest(coalesce(sum(p.net_rental_credit),0)-r.rental_total,0) AS overpaid,
   coalesce(sum(p.unresolved_received_funds),0) AS unresolved_received_funds,
   CASE WHEN coalesce(sum(p.net_rental_credit),0)=0 THEN 'UNPAID'
     WHEN sum(p.net_rental_credit)<r.rental_total THEN 'PARTIALLY_PAID'
     WHEN sum(p.net_rental_credit)=r.rental_total THEN 'PAID' ELSE 'OVERPAID' END AS aggregate_payment_state,
   count(p.id) FILTER(WHERE p.status='PENDING') AS pending_attempts,
   count(p.id) FILTER(WHERE p.status='PAID_NEEDS_REVIEW') AS review_attempts
 FROM lumora.reservations r LEFT JOIN lumora.payment_totals p ON p.reservation_id=r.id GROUP BY r.id;

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.payments) OR EXISTS(SELECT 1 FROM lumora.payment_events) OR EXISTS(SELECT 1 FROM lumora.payment_refunds)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits','payments','payment_events','payment_refunds'))
 THEN RAISE EXCEPTION 'Payment rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP VIEW lumora.reservation_payment_totals;
DROP VIEW lumora.payment_totals;
DROP TABLE lumora.payment_refunds;
DROP TABLE lumora.payment_events;
DROP TABLE lumora.payments;
DROP FUNCTION lumora.guard_payment_refund();
DROP FUNCTION lumora.guard_payment();
