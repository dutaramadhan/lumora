-- Up Migration
ALTER TABLE lumora.rental_packages
  ADD COLUMN media_version integer NOT NULL DEFAULT 1 CHECK (media_version > 0);

CREATE TABLE lumora.website_content (
  product_id uuid PRIMARY KEY REFERENCES lumora.products(id),
  version integer NOT NULL CHECK (version > 0),
  hero_title text NOT NULL CHECK (length(hero_title) <= 160),
  hero_subtitle text NOT NULL CHECK (length(hero_subtitle) <= 400),
  hero_cta text NOT NULL CHECK (length(hero_cta) <= 60)
);

CREATE TABLE lumora.media_placements (
  product_id uuid NOT NULL REFERENCES lumora.products(id),
  package_id uuid,
  area text NOT NULL CHECK (area IN ('PACKAGE','HERO','GALLERY')),
  media_id uuid NOT NULL REFERENCES lumora.media_objects(id),
  position integer NOT NULL CHECK (position >= 0),
  alt text NOT NULL CHECK (length(btrim(alt)) BETWEEN 1 AND 300),
  visible boolean NOT NULL,
  is_cover boolean NOT NULL DEFAULT false,
  FOREIGN KEY (product_id,package_id) REFERENCES lumora.rental_packages(product_id,id),
  CHECK ((area = 'PACKAGE') = (package_id IS NOT NULL)),
  CHECK (area = 'PACKAGE' OR NOT is_cover),
  CHECK (area <> 'HERO' OR position = 0),
  UNIQUE NULLS NOT DISTINCT (product_id, package_id, area, position),
  UNIQUE NULLS NOT DISTINCT (product_id, package_id, area, media_id)
);
CREATE UNIQUE INDEX media_placements_one_cover ON lumora.media_placements(package_id) WHERE is_cover;
CREATE INDEX media_placements_by_media ON lumora.media_placements(media_id);

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM lumora.media_placements) OR EXISTS (SELECT FROM lumora.website_content)
     OR EXISTS (SELECT FROM lumora.media_objects)
     OR EXISTS (SELECT FROM lumora.rental_package_revisions)
     OR EXISTS (SELECT FROM lumora.users)
     OR EXISTS (SELECT FROM lumora.activity_logs) THEN
    RAISE EXCEPTION 'Application history exists; use forward repair';
  END IF;
END $$;
DROP TABLE lumora.media_placements;
DROP TABLE lumora.website_content;
ALTER TABLE lumora.rental_packages DROP COLUMN media_version;
