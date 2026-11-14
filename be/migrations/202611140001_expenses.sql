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
 THEN RAISE EXCEPTION 'Expense rollback requires untouched history; use forward repair'; END IF;
END $$;
DROP TABLE lumora.expenses;
DROP FUNCTION lumora.guard_expense();
