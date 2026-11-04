-- Up Migration
CREATE TABLE lumora.business_config_revisions (
 id uuid PRIMARY KEY,
 product_id uuid NOT NULL REFERENCES lumora.products(id),
 purpose text NOT NULL CHECK(purpose IN ('SYNTHETIC','PRODUCTION')),
 min_days integer CHECK(min_days BETWEEN 1 AND 366),
 max_days integer CHECK(max_days BETWEEN 1 AND 366),
 dp_percent integer NOT NULL DEFAULT 50 CHECK(dp_percent BETWEEN 1 AND 100),
 deposit_per_unit bigint CHECK(deposit_per_unit>=0),
 pickup_enabled boolean NOT NULL,
 terms jsonb NOT NULL CHECK(jsonb_typeof(terms)='object' AND octet_length(terms::text)<=20000),
 sealed boolean NOT NULL DEFAULT false,
 created_by uuid NOT NULL REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(min_days IS NULL OR max_days IS NULL OR min_days<=max_days),
 UNIQUE(product_id,id)
);
CREATE TABLE lumora.business_config_rates (
 revision_id uuid NOT NULL REFERENCES lumora.business_config_revisions(id),
 days integer NOT NULL CHECK(days BETWEEN 1 AND 366),
 amount bigint NOT NULL CHECK(amount>0),
 PRIMARY KEY(revision_id,days)
);
CREATE TABLE lumora.business_config_regions (
 revision_id uuid NOT NULL REFERENCES lumora.business_config_revisions(id),
 code text NOT NULL CHECK(code ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
 label text NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 100),
 fee bigint NOT NULL CHECK(fee>=0),
 PRIMARY KEY(revision_id,code)
);
CREATE TABLE lumora.business_config_approvals (
 revision_id uuid PRIMARY KEY REFERENCES lumora.business_config_revisions(id),
 product_id uuid NOT NULL,
 approved_by uuid NOT NULL REFERENCES lumora.users(id),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(product_id,revision_id),
 FOREIGN KEY(product_id,revision_id) REFERENCES lumora.business_config_revisions(product_id,id)
);
CREATE TABLE lumora.business_config_state (
 product_id uuid PRIMARY KEY REFERENCES lumora.products(id),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 draft_id uuid,
 published_id uuid,
 FOREIGN KEY(product_id,draft_id) REFERENCES lumora.business_config_revisions(product_id,id),
 FOREIGN KEY(product_id,published_id) REFERENCES lumora.business_config_approvals(product_id,revision_id)
);
CREATE TABLE lumora.quote_adjustment_authorizations (
 id uuid PRIMARY KEY,
 revision_id uuid NOT NULL REFERENCES lumora.business_config_approvals(revision_id),
 amount bigint NOT NULL CHECK(amount<>0),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text)<=30000),
 authorized_by uuid NOT NULL REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION lumora.seal_business_config() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Configuration history is immutable'; END IF;
 IF OLD.sealed OR NOT NEW.sealed OR (to_jsonb(NEW)-'sealed') IS DISTINCT FROM (to_jsonb(OLD)-'sealed')
 THEN RAISE EXCEPTION 'Configuration history is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_business_revision BEFORE UPDATE OR DELETE ON lumora.business_config_revisions FOR EACH ROW EXECUTE FUNCTION lumora.seal_business_config();
CREATE FUNCTION lumora.guard_business_config_insert() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE is_sealed boolean; BEGIN
 SELECT sealed INTO is_sealed FROM lumora.business_config_revisions WHERE id=NEW.revision_id FOR SHARE;
 IF TG_TABLE_NAME='business_config_approvals' THEN
   IF NOT is_sealed THEN RAISE EXCEPTION 'Approval requires sealed configuration'; END IF;
 ELSE
   IF is_sealed THEN RAISE EXCEPTION 'Configuration history is immutable'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_business_rate BEFORE INSERT ON lumora.business_config_rates FOR EACH ROW EXECUTE FUNCTION lumora.guard_business_config_insert();
CREATE TRIGGER guard_business_region BEFORE INSERT ON lumora.business_config_regions FOR EACH ROW EXECUTE FUNCTION lumora.guard_business_config_insert();
CREATE TRIGGER guard_business_approval BEFORE INSERT ON lumora.business_config_approvals FOR EACH ROW EXECUTE FUNCTION lumora.guard_business_config_insert();
CREATE TRIGGER immutable_business_rate BEFORE UPDATE OR DELETE ON lumora.business_config_rates FOR EACH ROW EXECUTE FUNCTION lumora.reject_content_mutation();
CREATE TRIGGER immutable_business_region BEFORE UPDATE OR DELETE ON lumora.business_config_regions FOR EACH ROW EXECUTE FUNCTION lumora.reject_content_mutation();
CREATE TRIGGER immutable_business_approval BEFORE UPDATE OR DELETE ON lumora.business_config_approvals FOR EACH ROW EXECUTE FUNCTION lumora.reject_content_mutation();
CREATE TRIGGER immutable_quote_authorization BEFORE UPDATE OR DELETE ON lumora.quote_adjustment_authorizations FOR EACH ROW EXECUTE FUNCTION lumora.reject_content_mutation();
INSERT INTO lumora.business_config_state(product_id) SELECT id FROM lumora.products;

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.business_config_revisions) OR EXISTS(SELECT 1 FROM lumora.quote_adjustment_authorizations)
 OR EXISTS(SELECT 1 FROM lumora.business_config_state WHERE version<>1 OR draft_id IS NOT NULL OR published_id IS NOT NULL)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.activity_logs)
 OR EXISTS(SELECT 1 FROM lumora.admin_sessions) OR EXISTS(SELECT 1 FROM lumora.login_rate_limits)
 OR EXISTS(SELECT 1 FROM lumora.media_objects) OR EXISTS(SELECT 1 FROM lumora.product_content_revisions)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','activity_logs','login_rate_limits','products','product_content_revisions','product_publications','inventory_units','media_objects','media_approvals','business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations'))
 THEN RAISE EXCEPTION 'Configuration rollback requires untouched foundation; use forward repair'; END IF;
END $$;
DROP TABLE lumora.quote_adjustment_authorizations;
DROP TABLE lumora.business_config_state;
DROP TABLE lumora.business_config_approvals;
DROP TABLE lumora.business_config_regions;
DROP TABLE lumora.business_config_rates;
DROP TABLE lumora.business_config_revisions;
DROP FUNCTION lumora.guard_business_config_insert();
DROP FUNCTION lumora.seal_business_config();
