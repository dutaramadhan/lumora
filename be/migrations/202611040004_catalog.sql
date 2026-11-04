-- Up Migration
CREATE TABLE lumora.products (
  id uuid PRIMARY KEY,
  singleton boolean NOT NULL DEFAULT true UNIQUE CHECK(singleton),
  slug text NOT NULL UNIQUE CHECK(slug = 'standing-rotary-premium'),
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  draft_revision_id uuid,
  published_revision_id uuid
);
CREATE TABLE lumora.product_content_revisions (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES lumora.products(id),
  content jsonb NOT NULL CHECK(jsonb_typeof(content) = 'object' AND octet_length(content::text) <= 20000),
  created_by uuid NOT NULL REFERENCES lumora.users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(product_id,id)
);
CREATE TABLE lumora.product_publications (
  product_id uuid NOT NULL,
  revision_id uuid PRIMARY KEY,
  approved_by uuid NOT NULL REFERENCES lumora.users(id),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(product_id,revision_id),
  FOREIGN KEY(product_id,revision_id) REFERENCES lumora.product_content_revisions(product_id,id)
);
ALTER TABLE lumora.products ADD FOREIGN KEY(id,draft_revision_id) REFERENCES lumora.product_content_revisions(product_id,id);
ALTER TABLE lumora.products ADD FOREIGN KEY(id,published_revision_id) REFERENCES lumora.product_publications(product_id,revision_id);
CREATE TABLE lumora.inventory_units (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES lumora.products(id),
  code text NOT NULL UNIQUE CHECK(code IN ('ROTARY-001','ROTARY-002')),
  condition text CHECK(condition IN ('GOOD','MINOR_DAMAGE','DAMAGED')),
  is_active boolean NOT NULL DEFAULT false,
  CHECK(NOT is_active OR condition IS NOT NULL)
);
CREATE INDEX inventory_units_product_idx ON lumora.inventory_units(product_id);
CREATE INDEX product_revisions_product_idx ON lumora.product_content_revisions(product_id);
CREATE FUNCTION lumora.reject_content_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Product revisions and approvals are immutable'; END $$;
CREATE TRIGGER immutable_product_revision BEFORE UPDATE OR DELETE ON lumora.product_content_revisions
  FOR EACH ROW EXECUTE FUNCTION lumora.reject_content_mutation();
CREATE TRIGGER immutable_product_approval BEFORE UPDATE OR DELETE ON lumora.product_publications
  FOR EACH ROW EXECUTE FUNCTION lumora.reject_content_mutation();
CREATE FUNCTION lumora.protect_catalog_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Catalog identities cannot be deleted'; END IF;
  IF TG_TABLE_NAME='products' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.slug IS DISTINCT FROM OLD.slug THEN RAISE EXCEPTION 'Product identity is immutable'; END IF;
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.product_id IS DISTINCT FROM OLD.product_id THEN RAISE EXCEPTION 'Unit identity is immutable'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_product_identity BEFORE UPDATE OR DELETE ON lumora.products FOR EACH ROW EXECUTE FUNCTION lumora.protect_catalog_identity();
CREATE TRIGGER immutable_unit_identity BEFORE UPDATE OR DELETE ON lumora.inventory_units FOR EACH ROW EXECUTE FUNCTION lumora.protect_catalog_identity();
INSERT INTO lumora.products(id,slug) VALUES ('23000000-0000-4000-8000-000000000001','standing-rotary-premium');
INSERT INTO lumora.inventory_units(id,product_id,code) VALUES
 ('23000000-0000-4000-8000-000000000002','23000000-0000-4000-8000-000000000001','ROTARY-001'),
 ('23000000-0000-4000-8000-000000000003','23000000-0000-4000-8000-000000000001','ROTARY-002');

-- Down Migration
-- Only the untouched seed in an otherwise empty foundation can be rolled back.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM lumora.users) OR EXISTS(SELECT 1 FROM lumora.admin_sessions)
 OR EXISTS(SELECT 1 FROM lumora.activity_logs) OR EXISTS(SELECT 1 FROM lumora.login_rate_limits)
 OR EXISTS(SELECT 1 FROM lumora.product_content_revisions) OR EXISTS(SELECT 1 FROM lumora.product_publications)
 OR EXISTS(SELECT 1 FROM lumora.products WHERE version<>1 OR draft_revision_id IS NOT NULL OR published_revision_id IS NOT NULL)
 OR EXISTS(SELECT 1 FROM lumora.inventory_units WHERE condition IS NOT NULL OR is_active)
 OR (SELECT count(*) FROM lumora.products)<>1 OR (SELECT count(*) FROM lumora.inventory_units)<>2
 OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN
   ('users','admin_sessions','activity_logs','login_rate_limits','products','product_content_revisions','product_publications','inventory_units'))
 THEN RAISE EXCEPTION 'Catalog rollback requires untouched seed and empty foundation; use forward repair'; END IF;
END $$;
ALTER TABLE lumora.products DROP CONSTRAINT products_id_draft_revision_id_fkey;
ALTER TABLE lumora.products DROP CONSTRAINT products_id_published_revision_id_fkey;
DROP TABLE lumora.inventory_units;
DROP TABLE lumora.product_publications;
DROP TABLE lumora.product_content_revisions;
DROP TABLE lumora.products;
DROP FUNCTION lumora.protect_catalog_identity();
DROP FUNCTION lumora.reject_content_mutation();
