-- Up Migration
ALTER TABLE lumora.rental_package_revisions
  ADD COLUMN description text,
  ADD CONSTRAINT rental_package_daily_content CHECK (
    description IS NULL OR (
      length(description) <= 2000 AND items = '[]'::jsonb
      AND (cardinality(rate_days) = 0 OR rate_days = ARRAY[1])
    )
  );

CREATE OR REPLACE FUNCTION lumora.guard_reservation_package() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.package_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM lumora.rental_packages p
    JOIN lumora.rental_package_revisions r ON r.package_id=p.id AND r.id=p.published_id
    WHERE p.id=NEW.package_id AND p.product_id=NEW.product_id AND NOT p.archived
      AND r.id=NEW.package_revision_id AND r.purpose='PRODUCTION'
      AND NEW.pricing_snapshot->'package' = (
        jsonb_build_object('id',p.id,'revision_id',r.id,'name',r.name,'items',r.items)
        || CASE WHEN r.description IS NULL THEN '{}'::jsonb
           ELSE jsonb_build_object('description',r.description) END
      )
  ) THEN
    RAISE EXCEPTION 'Reservation package must match its approved revision' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM lumora.rental_package_revisions) THEN
    RAISE EXCEPTION 'Package revisions exist; use forward repair';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION lumora.guard_reservation_package() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.package_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM lumora.rental_packages p
    JOIN lumora.rental_package_revisions r ON r.package_id=p.id AND r.id=p.published_id
    WHERE p.id=NEW.package_id AND p.product_id=NEW.product_id AND NOT p.archived
      AND r.id=NEW.package_revision_id AND r.purpose='PRODUCTION'
      AND NEW.pricing_snapshot->'package' = jsonb_build_object(
        'id',p.id,'revision_id',r.id,'name',r.name,'items',r.items
      )
  ) THEN
    RAISE EXCEPTION 'Reservation package must match its approved revision' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE lumora.rental_package_revisions DROP COLUMN description;
