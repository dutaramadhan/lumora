-- Up Migration
ALTER TABLE lumora.payment_initiations ADD COLUMN balance_snapshot jsonb CHECK(jsonb_typeof(balance_snapshot)='object');
ALTER TABLE lumora.payment_initiations ADD COLUMN final_deadline timestamptz CHECK(isfinite(final_deadline));
ALTER TABLE lumora.payment_initiations ADD CONSTRAINT final_metadata_pair CHECK((balance_snapshot IS NULL)=(final_deadline IS NULL));

CREATE FUNCTION lumora.final_balance_basis(booking uuid,ignored uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('rental_total',r.rental_total::text,'payments',coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',p.id,'status',p.status,'amount',p.amount::text,'refunds',coalesce((
     SELECT jsonb_agg(jsonb_build_array(f.id,f.status,f.amount::text) ORDER BY f.id) FROM lumora.payment_refunds f WHERE f.payment_id=p.id
   ),'[]'::jsonb)) ORDER BY p.id) FROM lumora.payments p WHERE p.reservation_id=r.id AND p.id<>ignored
 ),'[]'::jsonb)) FROM lumora.reservations r WHERE r.id=booking
$$;
CREATE FUNCTION lumora.final_payment_eligible(target uuid) RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT coalesce((SELECT p.kind='FINAL' AND p.status='PENDING' AND p.expires_at>clock_timestamp()
   AND r.status='CONFIRMED' AND i.final_deadline>=p.expires_at AND i.final_deadline>clock_timestamp()
   AND t.outstanding=p.amount AND t.net_paid>0 AND t.review_attempts=0
   AND i.balance_snapshot=lumora.final_balance_basis(r.id,p.id)
   AND NOT EXISTS(SELECT 1 FROM lumora.payment_refunds f JOIN lumora.payments parent ON parent.id=f.payment_id WHERE parent.reservation_id=r.id AND f.status='PENDING')
   AND NOT EXISTS(SELECT 1 FROM lumora.payments other LEFT JOIN lumora.payment_initiations oi ON oi.payment_id=other.id
     WHERE other.reservation_id=r.id AND other.id<>p.id AND other.verified_at IS NULL
       AND (other.status='PENDING' OR (other.source='MIDTRANS' AND oi.state IS DISTINCT FROM 'COMPENSATED')))
 FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id
 JOIN lumora.payment_initiations i ON i.payment_id=p.id JOIN lumora.reservation_payment_totals t ON t.reservation_id=r.id WHERE p.id=target),false)
$$;

CREATE OR REPLACE FUNCTION lumora.guard_payment_initiation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Initiation history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.state<>'NEW' THEN RAISE EXCEPTION 'Initiations start unsent' USING ERRCODE='23514'; END IF;
   PERFORM id FROM lumora.payments WHERE id=NEW.payment_id AND source='MIDTRANS' AND status='PENDING' AND expires_at IS NOT NULL
     AND ((command_scope='INITIAL_RENTAL_PAYMENT' AND NEW.balance_snapshot IS NULL)
       OR (command_scope='FINAL_RENTAL_PAYMENT' AND NEW.balance_snapshot IS NOT NULL AND NEW.final_deadline>=expires_at));
   IF NOT FOUND THEN RAISE EXCEPTION 'Snap initiation requires a pending provider attempt with matching expiry metadata' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 IF ROW(NEW.payment_id,NEW.environment,NEW.enabled_payments,NEW.created_at,NEW.balance_snapshot,NEW.final_deadline) IS DISTINCT FROM ROW(OLD.payment_id,OLD.environment,OLD.enabled_payments,OLD.created_at,OLD.balance_snapshot,OLD.final_deadline)
 OR (OLD.dispatch_id IS NOT NULL AND ROW(NEW.dispatch_id,NEW.sent_at) IS DISTINCT FROM ROW(OLD.dispatch_id,OLD.sent_at))
 OR (OLD.snap_token IS NOT NULL AND ROW(NEW.snap_token,NEW.redirect_url) IS DISTINCT FROM ROW(OLD.snap_token,OLD.redirect_url))
 OR (OLD.state<>'NEW' AND NEW.state='NEW') OR (OLD.state='NEW' AND NEW.state NOT IN ('NEW','SENDING'))
 OR (OLD.state IN ('READY','COMPENSATED') AND ROW(NEW.state,NEW.snap_token,NEW.redirect_url) IS DISTINCT FROM ROW(OLD.state,OLD.snap_token,OLD.redirect_url))
 OR (OLD.state='UNKNOWN' AND NEW.state NOT IN ('UNKNOWN','COMPENSATED'))
 THEN RAISE EXCEPTION 'Initiation identity/send outcome cannot be rewritten' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.payments) OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units','media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations','customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits','payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks'))
 THEN RAISE EXCEPTION 'Final payment rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP FUNCTION lumora.final_payment_eligible(uuid);
DROP FUNCTION lumora.final_balance_basis(uuid,uuid);
ALTER TABLE lumora.payment_initiations DROP CONSTRAINT final_metadata_pair;
ALTER TABLE lumora.payment_initiations DROP COLUMN final_deadline;
ALTER TABLE lumora.payment_initiations DROP COLUMN balance_snapshot;
CREATE OR REPLACE FUNCTION lumora.guard_payment_initiation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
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
 OR (OLD.state<>'NEW' AND NEW.state='NEW') OR (OLD.state='NEW' AND NEW.state NOT IN ('NEW','SENDING'))
 OR (OLD.state IN ('READY','COMPENSATED') AND ROW(NEW.state,NEW.snap_token,NEW.redirect_url) IS DISTINCT FROM ROW(OLD.state,OLD.snap_token,OLD.redirect_url))
 OR (OLD.state='UNKNOWN' AND NEW.state NOT IN ('UNKNOWN','COMPENSATED'))
 THEN RAISE EXCEPTION 'Initiation identity/send outcome cannot be rewritten' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
