-- Up Migration
-- Final per-unit inspection facts. #54 owns the physical inspection writer;
-- this migration exposes no HTTP inspection/clearance command or business seed.
CREATE TABLE lumora.return_items (
 id uuid PRIMARY KEY,
 reservation_unit_id uuid NOT NULL UNIQUE REFERENCES lumora.reservation_units(id),
 returned_at timestamptz NOT NULL CHECK(isfinite(returned_at)),
 inspected_at timestamptz NOT NULL CHECK(isfinite(inspected_at) AND inspected_at>=returned_at),
 inspector_id uuid NOT NULL REFERENCES lumora.users(id),
 condition text NOT NULL CHECK(condition IN ('GOOD','MINOR_DAMAGE','DAMAGED')),
 notes text NOT NULL CHECK(length(btrim(notes)) BETWEEN 1 AND 2500),
 evidence_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at))
);
CREATE INDEX return_items_inspector_idx ON lumora.return_items(inspector_id);
CREATE INDEX return_items_evidence_idx ON lumora.return_items(evidence_id);
CREATE TABLE lumora.deposits (
 id uuid PRIMARY KEY,
 reservation_id uuid NOT NULL UNIQUE REFERENCES lumora.reservations(id),
 expected_amount bigint NOT NULL CHECK(expected_amount>=0),
 version integer NOT NULL DEFAULT 0 CHECK(version>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at))
);
CREATE TABLE lumora.damage_claims (
 id uuid PRIMARY KEY,
 deposit_id uuid NOT NULL UNIQUE REFERENCES lumora.deposits(id),
 amount bigint NOT NULL CHECK(amount>=0),
 assessment_reference text NOT NULL CHECK(length(btrim(assessment_reference)) BETWEEN 1 AND 200),
 policy_reference text NOT NULL CHECK(length(btrim(policy_reference)) BETWEEN 1 AND 500),
 evidence_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 assessed_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(assessed_at))
);
CREATE TABLE lumora.deposit_movements (
 id uuid PRIMARY KEY,
 deposit_id uuid NOT NULL REFERENCES lumora.deposits(id),
 movement_type text NOT NULL CHECK(movement_type IN ('COLLECTED','USED','REFUNDED')),
 amount bigint NOT NULL CHECK(amount>0),
 method text CHECK(length(btrim(method)) BETWEEN 1 AND 40),
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 200),
 evidence_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(recorded_at)),
 CHECK((movement_type='USED')=(method IS NULL))
);
CREATE UNIQUE INDEX deposit_cash_reference_idx ON lumora.deposit_movements(deposit_id,movement_type,method,reference) WHERE movement_type<>'USED';
CREATE UNIQUE INDEX deposit_cash_evidence_idx ON lumora.deposit_movements(deposit_id,movement_type,evidence_id) WHERE movement_type<>'USED';
CREATE INDEX deposit_movements_history_idx ON lumora.deposit_movements(deposit_id,recorded_at DESC,id DESC);
CREATE INDEX deposit_movements_actor_idx ON lumora.deposit_movements(actor_id);
CREATE TABLE lumora.damage_receipts (
 id uuid PRIMARY KEY,
 claim_id uuid NOT NULL REFERENCES lumora.damage_claims(id),
 amount bigint NOT NULL CHECK(amount>0),
 method text NOT NULL CHECK(length(btrim(method)) BETWEEN 1 AND 40),
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 200),
 evidence_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(recorded_at)),
 UNIQUE(claim_id,method,reference), UNIQUE(claim_id,evidence_id)
);
CREATE INDEX damage_receipts_actor_idx ON lumora.damage_receipts(actor_id);
CREATE TABLE lumora.deposit_command_keys (
 actor_id uuid NOT NULL REFERENCES lumora.users(id),
 key_digest char(64) NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 deposit_id uuid NOT NULL REFERENCES lumora.deposits(id),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=16000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at)),
 PRIMARY KEY(actor_id,key_digest)
);
CREATE INDEX deposit_keys_deposit_idx ON lumora.deposit_command_keys(deposit_id);
CREATE FUNCTION lumora.deposit_inspection_ready(booking uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT count(*)=r.quantity AND bool_and(i.id IS NOT NULL AND u.handed_over_at IS NOT NULL AND u.returned_at IS NOT NULL AND i.returned_at=u.returned_at AND i.inspected_at>=u.returned_at)
 FROM lumora.reservations r JOIN lumora.reservation_units u ON u.reservation_id=r.id
 LEFT JOIN lumora.return_items i ON i.reservation_unit_id=u.id WHERE r.id=booking GROUP BY r.quantity
$$;
CREATE FUNCTION lumora.guard_deposit_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE booking uuid; dep uuid; collected numeric; used numeric; refunded numeric; cash numeric; charge numeric; movement text;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Deposit, inspection and damage history is immutable' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='return_items' THEN
   IF NOT EXISTS(SELECT 1 FROM lumora.reservation_units u WHERE u.id=NEW.reservation_unit_id AND u.handed_over_at IS NOT NULL AND u.returned_at=NEW.returned_at AND u.allocation_state IN ('RETURNED_PENDING_INSPECTION','CLEARED'))
   OR NEW.inspected_at>clock_timestamp() OR NOT EXISTS(SELECT 1 FROM lumora.users WHERE id=NEW.inspector_id AND is_active AND role IN ('ADMIN','OWNER'))
   THEN RAISE EXCEPTION 'Inspection requires actual per-unit return and inspector' USING ERRCODE='23514'; END IF;
 ELSE
   IF TG_TABLE_NAME='damage_receipts' THEN SELECT deposit_id INTO dep FROM lumora.damage_claims WHERE id=NEW.claim_id;
   ELSE dep:=NEW.deposit_id; END IF;
   SELECT reservation_id INTO booking FROM lumora.deposits WHERE id=dep FOR UPDATE;
   IF TG_TABLE_NAME='damage_claims' THEN
     IF lumora.deposit_inspection_ready(booking) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Inspection is required' USING ERRCODE='23514'; END IF;
   ELSE
     IF TG_TABLE_NAME='deposit_movements' THEN movement:=NEW.movement_type; ELSE movement:='DAMAGE_RECEIPT'; END IF;
     SELECT coalesce(sum(amount) FILTER(WHERE movement_type='COLLECTED'),0),coalesce(sum(amount) FILTER(WHERE movement_type='USED'),0),coalesce(sum(amount) FILTER(WHERE movement_type='REFUNDED'),0)
     INTO collected,used,refunded FROM lumora.deposit_movements WHERE deposit_id=dep;
     SELECT amount INTO charge FROM lumora.damage_claims WHERE deposit_id=dep;
     SELECT coalesce(sum(p.amount),0) INTO cash FROM lumora.damage_receipts p JOIN lumora.damage_claims c ON c.id=p.claim_id WHERE c.deposit_id=dep;
     IF NEW.occurred_at>clock_timestamp() THEN RAISE EXCEPTION 'Future money timestamp' USING ERRCODE='23514'; END IF;
     IF movement='COLLECTED' THEN
       IF NOT EXISTS(SELECT 1 FROM lumora.reservations WHERE id=booking AND status IN ('AWAITING_PAYMENT','CONFIRMED','PREPARING','READY'))
       OR EXISTS(SELECT 1 FROM lumora.reservation_units WHERE reservation_id=booking AND handed_over_at IS NOT NULL)
       OR EXISTS(SELECT 1 FROM lumora.damage_claims WHERE deposit_id=dep)
       THEN RAISE EXCEPTION 'Deposit collection is pre-handoff only' USING ERRCODE='23514'; END IF;
     ELSE
       IF lumora.deposit_inspection_ready(booking) IS DISTINCT FROM true OR charge IS NULL THEN RAISE EXCEPTION 'Inspected damage assessment is required' USING ERRCODE='23514'; END IF;
       IF NEW.occurred_at<(SELECT max(i.inspected_at) FROM lumora.return_items i JOIN lumora.reservation_units u ON u.id=i.reservation_unit_id WHERE u.reservation_id=booking)
       THEN RAISE EXCEPTION 'Settlement money cannot precede inspection' USING ERRCODE='23514'; END IF;
       IF movement IN ('USED','REFUNDED') THEN
         IF used+refunded+NEW.amount>collected OR (movement='USED' AND used+cash+NEW.amount>charge)
         THEN RAISE EXCEPTION 'Deposit or damage budget exceeded' USING ERRCODE='23514'; END IF;
       ELSE
         IF used+cash+NEW.amount>charge THEN RAISE EXCEPTION 'Damage receipt budget exceeded' USING ERRCODE='23514'; END IF;
         IF EXISTS(SELECT 1 FROM lumora.deposit_movements WHERE deposit_id=dep AND movement_type='COLLECTED' AND ((method=NEW.method AND reference=NEW.reference) OR evidence_id=NEW.evidence_id))
         THEN RAISE EXCEPTION 'Incoming money already recorded as deposit' USING ERRCODE='23514'; END IF;
       END IF;
     END IF;
   END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM lumora.media_objects WHERE id=NEW.evidence_id AND kind='EVIDENCE' AND NOT archived)
 THEN RAISE EXCEPTION 'Private evidence is required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER return_item_guard BEFORE INSERT OR UPDATE OR DELETE ON lumora.return_items FOR EACH ROW EXECUTE FUNCTION lumora.guard_deposit_record();
CREATE TRIGGER deposit_movement_guard BEFORE INSERT OR UPDATE OR DELETE ON lumora.deposit_movements FOR EACH ROW EXECUTE FUNCTION lumora.guard_deposit_record();
CREATE TRIGGER damage_claim_guard BEFORE INSERT OR UPDATE OR DELETE ON lumora.damage_claims FOR EACH ROW EXECUTE FUNCTION lumora.guard_deposit_record();
CREATE TRIGGER damage_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON lumora.damage_receipts FOR EACH ROW EXECUTE FUNCTION lumora.guard_deposit_record();
CREATE TRIGGER deposit_key_immutable BEFORE UPDATE OR DELETE ON lumora.deposit_command_keys FOR EACH ROW EXECUTE FUNCTION lumora.reject_idempotency_mutation();
CREATE FUNCTION lumora.guard_deposit_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Deposit identity is retained'; END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.expected_amount IS DISTINCT FROM (SELECT deposit_expected FROM lumora.reservations WHERE id=NEW.reservation_id) THEN RAISE EXCEPTION 'Deposit expectation must match agreement'; END IF;
 ELSIF ROW(NEW.id,NEW.reservation_id,NEW.expected_amount,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.reservation_id,OLD.expected_amount,OLD.created_at) OR NEW.version<>OLD.version+1
 THEN RAISE EXCEPTION 'Deposit identity is immutable and version must advance'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER deposit_identity BEFORE INSERT OR UPDATE OR DELETE ON lumora.deposits FOR EACH ROW EXECUTE FUNCTION lumora.guard_deposit_identity();
CREATE VIEW lumora.deposit_totals AS
 SELECT d.id,d.reservation_id,d.expected_amount,d.version,
 coalesce(m.collected,0) collected,coalesce(m.used,0) used,coalesce(m.refunded,0) refunded,
 coalesce(m.collected,0)-coalesce(m.used,0)-coalesce(m.refunded,0) held,
 c.id claim_id,c.amount damage_assessed,coalesce(p.received,0) damage_received,
 CASE WHEN c.id IS NULL THEN NULL ELSE c.amount-coalesce(m.used,0)-coalesce(p.received,0) END damage_outstanding,
 CASE WHEN c.id IS NULL THEN NULL ELSE greatest(0,c.amount-coalesce(m.collected,0)) END excess_damage
 FROM lumora.deposits d
 LEFT JOIN LATERAL(SELECT sum(amount) FILTER(WHERE movement_type='COLLECTED') collected,sum(amount) FILTER(WHERE movement_type='USED') used,sum(amount) FILTER(WHERE movement_type='REFUNDED') refunded FROM lumora.deposit_movements WHERE deposit_id=d.id) m ON true
 LEFT JOIN lumora.damage_claims c ON c.deposit_id=d.id
 LEFT JOIN LATERAL(SELECT sum(amount) received FROM lumora.damage_receipts WHERE claim_id=c.id) p ON true;

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.deposits) OR EXISTS(SELECT 1 FROM lumora.return_items) OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.reservations) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units',
 'media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits',
 'payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys','payment_review_resolutions','reservation_events','reservation_command_keys','inventory_photos','return_items','deposits','deposit_movements','damage_claims','damage_receipts','deposit_command_keys'))
 THEN RAISE EXCEPTION 'Deposit rollback requires untouched history; use forward repair'; END IF;
END $$;
DROP VIEW lumora.deposit_totals;
DROP TABLE lumora.deposit_command_keys;
DROP TABLE lumora.damage_receipts;
DROP TABLE lumora.deposit_movements;
DROP TABLE lumora.damage_claims;
DROP TABLE lumora.deposits;
DROP TABLE lumora.return_items;
DROP FUNCTION lumora.guard_deposit_identity();
DROP FUNCTION lumora.guard_deposit_record();
DROP FUNCTION lumora.deposit_inspection_ready(uuid);
