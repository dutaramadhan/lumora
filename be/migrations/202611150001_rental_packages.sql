-- Up Migration
CREATE TABLE lumora.rental_packages (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES lumora.products(id),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  draft_id uuid,
  published_id uuid,
  archived boolean NOT NULL DEFAULT false,
  CHECK (NOT archived OR published_id IS NULL)
);

CREATE TABLE lumora.rental_package_revisions (
  id uuid PRIMARY KEY,
  package_id uuid NOT NULL REFERENCES lumora.rental_packages(id),
  purpose text NOT NULL CHECK (purpose IN ('SYNTHETIC','PRODUCTION')),
  name text CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 30),
  rate_days integer[] NOT NULL,
  rate_amounts bigint[] NOT NULL,
  created_by uuid NOT NULL REFERENCES lumora.users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (package_id, id),
  CHECK (cardinality(rate_days) = cardinality(rate_amounts) AND cardinality(rate_days) <= 366),
  CHECK (array_position(rate_days, NULL) IS NULL AND array_position(rate_amounts, NULL) IS NULL),
  CHECK (1 <= ALL(rate_days) AND 366 >= ALL(rate_days) AND 0 < ALL(rate_amounts))
);

CREATE TABLE lumora.rental_package_approvals (
  package_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  approved_by uuid NOT NULL REFERENCES lumora.users(id),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (package_id, revision_id),
  FOREIGN KEY (package_id, revision_id) REFERENCES lumora.rental_package_revisions(package_id, id)
);

ALTER TABLE lumora.rental_packages
  ADD FOREIGN KEY (id, draft_id) REFERENCES lumora.rental_package_revisions(package_id, id),
  ADD FOREIGN KEY (id, published_id) REFERENCES lumora.rental_package_approvals(package_id, revision_id);

CREATE INDEX rental_packages_product_idx ON lumora.rental_packages(product_id, id);

CREATE FUNCTION lumora.guard_rental_package_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Rental package history is immutable' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER rental_package_revision_immutable BEFORE UPDATE OR DELETE ON lumora.rental_package_revisions
  FOR EACH ROW EXECUTE FUNCTION lumora.guard_rental_package_history();
CREATE TRIGGER rental_package_approval_immutable BEFORE UPDATE OR DELETE ON lumora.rental_package_approvals
  FOR EACH ROW EXECUTE FUNCTION lumora.guard_rental_package_history();

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM lumora.rental_packages)
     OR EXISTS (SELECT 1 FROM lumora.users)
     OR EXISTS (SELECT 1 FROM lumora.activity_logs)
     OR EXISTS (SELECT 1 FROM lumora.reservations)
     OR EXISTS (
       SELECT 1 FROM pg_tables WHERE schemaname='lumora' AND tablename NOT IN (
         'users','admin_sessions','login_rate_limits','activity_logs','products','product_content_revisions','product_publications','inventory_units','media_objects','media_approvals',
         'business_config_revisions','business_config_rates','business_config_regions','business_config_approvals','business_config_state','quote_adjustment_authorizations',
         'customers','reservations','reservation_units','maintenance_blocks','checkout_idempotency_keys','inventory_events','inventory_command_keys','booking_sessions','booking_lookup_limits',
         'payments','payment_events','payment_refunds','payment_initiations','payment_reconciliation_tasks','financial_command_keys','payment_review_resolutions','reservation_events','reservation_command_keys',
         'inventory_photos','return_items','deposits','deposit_movements','damage_claims','damage_receipts','deposit_command_keys','deliveries','fulfillment_events','unit_movements','fulfillment_command_keys',
         'return_receipts','unit_damages','unit_damage_reviews','unit_repair_closures','return_command_keys','expenses',
         'rental_packages','rental_package_revisions','rental_package_approvals'
       )
     )
  THEN
    RAISE EXCEPTION 'Package rollback requires untouched history; use forward repair';
  END IF;
END $$;
DROP TABLE lumora.rental_packages, lumora.rental_package_revisions, lumora.rental_package_approvals;
DROP FUNCTION lumora.guard_rental_package_history();
