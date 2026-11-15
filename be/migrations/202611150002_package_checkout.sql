-- Up Migration
CREATE FUNCTION lumora.valid_checkout_pricing(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN value->>'schema_version' = '2' AND jsonb_typeof(value->'schema_version') = 'number' THEN
      octet_length(value::text) <= 30000
        AND jsonb_typeof(value->'package') = 'object'
        AND lumora.valid_reservation_pricing(
          jsonb_set(value - 'package', '{schema_version}', '1'::jsonb)
        )
    ELSE lumora.valid_reservation_pricing(value)
  END
$$;

ALTER TABLE lumora.rental_packages
  ADD CONSTRAINT rental_packages_product_identity UNIQUE (product_id, id);

ALTER TABLE lumora.reservations
  ADD COLUMN package_id uuid,
  ADD COLUMN package_revision_id uuid,
  ADD CONSTRAINT reservation_package_product_fk
    FOREIGN KEY (product_id, package_id) REFERENCES lumora.rental_packages(product_id, id),
  ADD CONSTRAINT reservation_package_approval_fk
    FOREIGN KEY (package_id, package_revision_id)
    REFERENCES lumora.rental_package_approvals(package_id, revision_id),
  ADD CONSTRAINT reservation_package_snapshot CHECK (
    (CASE WHEN pricing_snapshot->'schema_version' = '2'::jsonb THEN
      pricing_snapshot->'package'->>'id' = package_id::text
        AND pricing_snapshot->'package'->>'revision_id' = package_revision_id::text
        AND adjustment_authorization_id IS NULL
    ELSE package_id IS NULL AND package_revision_id IS NULL END) IS TRUE
  ),
  DROP CONSTRAINT reservations_pricing_snapshot_check,
  ADD CONSTRAINT reservations_pricing_snapshot_check
    CHECK (lumora.valid_checkout_pricing(pricing_snapshot) IS TRUE);

CREATE FUNCTION lumora.guard_reservation_package() RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE TRIGGER reservation_package_at_creation BEFORE INSERT ON lumora.reservations
  FOR EACH ROW EXECUTE FUNCTION lumora.guard_reservation_package();

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM lumora.reservations)
     OR EXISTS (SELECT 1 FROM lumora.users)
     OR EXISTS (SELECT 1 FROM lumora.activity_logs)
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
    RAISE EXCEPTION 'Package checkout rollback requires untouched history; use forward repair';
  END IF;
END $$;
DROP TRIGGER reservation_package_at_creation ON lumora.reservations;
DROP FUNCTION lumora.guard_reservation_package();
ALTER TABLE lumora.reservations
  DROP COLUMN package_id,
  DROP COLUMN package_revision_id,
  DROP CONSTRAINT reservations_pricing_snapshot_check,
  ADD CONSTRAINT reservations_pricing_snapshot_check
    CHECK (lumora.valid_reservation_pricing(pricing_snapshot) IS TRUE);
ALTER TABLE lumora.rental_packages DROP CONSTRAINT rental_packages_product_identity;
DROP FUNCTION lumora.valid_checkout_pricing(jsonb);
