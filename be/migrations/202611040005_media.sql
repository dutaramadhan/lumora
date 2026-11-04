-- Up Migration
CREATE TABLE lumora.media_objects (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('PRODUCT','EVIDENCE')),
 original bytea NOT NULL CHECK(octet_length(original) BETWEEN 1 AND 5242880),
 original_type text NOT NULL CHECK(original_type IN ('image/jpeg','image/png','image/webp')),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 preview bytea NOT NULL CHECK(octet_length(preview) BETWEEN 1 AND 5242880),
 width integer NOT NULL CHECK(width BETWEEN 1 AND 2400),
 height integer NOT NULL CHECK(height BETWEEN 1 AND 2400),
 created_by uuid NOT NULL REFERENCES lumora.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 archived boolean NOT NULL DEFAULT false,
 published boolean NOT NULL DEFAULT false,
 approval_id uuid,
 alt text,
 CHECK(NOT published OR (kind='PRODUCT' AND NOT archived AND approval_id IS NOT NULL AND alt IS NOT NULL AND length(trim(alt)) BETWEEN 1 AND 300))
);
CREATE TABLE lumora.media_approvals (
 id uuid PRIMARY KEY,
 media_id uuid NOT NULL REFERENCES lumora.media_objects(id),
 alt text NOT NULL CHECK(length(trim(alt)) BETWEEN 1 AND 300),
 approved_by uuid NOT NULL REFERENCES lumora.users(id),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(media_id,id)
);
ALTER TABLE lumora.media_objects ADD CONSTRAINT media_current_approval_fk
 FOREIGN KEY(id,approval_id) REFERENCES lumora.media_approvals(media_id,id);
CREATE TRIGGER immutable_media_approval BEFORE UPDATE OR DELETE ON lumora.media_approvals
 FOR EACH ROW EXECUTE FUNCTION lumora.reject_content_mutation();
CREATE FUNCTION lumora.protect_media_original() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Media evidence must be retained'; END IF;
 IF ROW(NEW.id,NEW.kind,NEW.original,NEW.original_type,NEW.sha256,NEW.preview,NEW.width,NEW.height,NEW.created_by,NEW.created_at)
 IS DISTINCT FROM ROW(OLD.id,OLD.kind,OLD.original,OLD.original_type,OLD.sha256,OLD.preview,OLD.width,OLD.height,OLD.created_by,OLD.created_at)
 THEN RAISE EXCEPTION 'Media identity and evidence are immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_media_original BEFORE UPDATE OR DELETE ON lumora.media_objects
 FOR EACH ROW EXECUTE FUNCTION lumora.protect_media_original();
CREATE INDEX media_approvals_object_idx ON lumora.media_approvals(media_id);

-- Down Migration
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.media_objects) OR EXISTS(SELECT 1 FROM lumora.media_approvals)
 OR EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.admin_sessions)
 OR EXISTS(SELECT 1 FROM lumora.activity_logs) OR EXISTS(SELECT 1 FROM lumora.login_rate_limits)
 OR EXISTS(SELECT 1 FROM lumora.product_content_revisions)
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
 ('users','admin_sessions','activity_logs','login_rate_limits','products','product_content_revisions','product_publications','inventory_units','media_objects','media_approvals'))
 THEN RAISE EXCEPTION 'Media rollback requires empty storage and foundation; use forward repair'; END IF;
END $$;
ALTER TABLE lumora.media_objects DROP CONSTRAINT media_current_approval_fk;
DROP TABLE lumora.media_approvals;
DROP TABLE lumora.media_objects;
DROP FUNCTION lumora.protect_media_original();
