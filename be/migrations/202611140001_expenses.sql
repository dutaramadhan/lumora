-- Up Migration
CREATE TABLE lumora.expenses (
 id uuid PRIMARY KEY,
 category text NOT NULL CHECK(category IN ('MAINTENANCE','REPAIR','CLEANING','TRANSPORT','DECORATION','MARKETING','OTHER')),
 amount bigint NOT NULL CHECK(amount>0),
 spent_at timestamptz NOT NULL CHECK(isfinite(spent_at)),
 description text CHECK(length(btrim(description)) BETWEEN 1 AND 2500),
 evidence_id uuid REFERENCES lumora.media_objects(id),
 created_by uuid NOT NULL REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 key_digest char(64) NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
 request_digest char(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 UNIQUE(created_by,key_digest)
);
CREATE INDEX expenses_spent_idx ON lumora.expenses(spent_at DESC,id DESC);
CREATE INDEX expenses_category_spent_idx ON lumora.expenses(category,spent_at DESC,id DESC);
CREATE FUNCTION lumora.guard_expense() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Expense history is immutable'; END IF;
 IF NEW.spent_at>clock_timestamp()
 OR NOT EXISTS(SELECT 1 FROM lumora.users WHERE id=NEW.created_by AND is_active AND role IN ('ADMIN','OWNER') FOR SHARE)
 OR (NEW.evidence_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM lumora.media_objects WHERE id=NEW.evidence_id AND kind='EVIDENCE' AND NOT archived FOR SHARE))
 THEN RAISE EXCEPTION 'Expense requires actual time, active actor and eligible evidence' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER expense_guard BEFORE INSERT OR UPDATE OR DELETE ON lumora.expenses FOR EACH ROW EXECUTE FUNCTION lumora.guard_expense();

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.expenses) OR EXISTS(SELECT 1 FROM lumora.users)
 OR EXISTS(SELECT 1 FROM lumora.activity_logs) OR EXISTS(SELECT 1 FROM lumora.reservations)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units','media_objects','media_approvals',
 'business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
 'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits',
 'payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys','payment_review_resolutions','reservation_events','reservation_command_keys',
 'inventory_photos','return_items','deposits','deposit_movements','damage_claims','damage_receipts','deposit_command_keys','deliveries','fulfillment_events','unit_movements','fulfillment_command_keys',
 'return_receipts','unit_damages','unit_damage_reviews','unit_repair_closures','return_command_keys','expenses'))
 THEN RAISE EXCEPTION 'Expense rollback requires untouched history; use forward repair'; END IF;
END $$;
DROP TABLE lumora.expenses;
DROP FUNCTION lumora.guard_expense();
