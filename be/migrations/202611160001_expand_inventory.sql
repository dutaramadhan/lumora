-- Up Migration
CREATE SEQUENCE lumora.inventory_unit_number_seq START WITH 3;
ALTER TABLE lumora.inventory_units DROP CONSTRAINT inventory_units_code_check,
  ADD CONSTRAINT inventory_units_code_check CHECK(code ~ '^ROTARY-([0-9]{3}|[1-9][0-9]{3,18})$');
ALTER TABLE lumora.reservations DROP CONSTRAINT reservations_quantity_check,
  ADD CONSTRAINT reservations_quantity_check CHECK(quantity > 0);
ALTER TABLE lumora.inventory_events DROP CONSTRAINT inventory_events_action_check,
  DROP CONSTRAINT inventory_events_check,
  ADD CONSTRAINT inventory_events_action_check CHECK(action IN ('UNIT_CREATED','CONDITION_CHANGED','MAINTENANCE_CREATED','MAINTENANCE_CANCELLED')),
  ADD CONSTRAINT inventory_events_check CHECK((action IN ('UNIT_CREATED','CONDITION_CHANGED'))=(maintenance_id IS NULL));

ALTER TABLE lumora.reservation_events DROP CONSTRAINT reservation_events_before_state_check,
  ADD CONSTRAINT reservation_events_before_state_check CHECK(jsonb_typeof(before_state)='object');
ALTER TABLE lumora.reservation_events DROP CONSTRAINT reservation_events_after_state_check,
  ADD CONSTRAINT reservation_events_after_state_check CHECK(jsonb_typeof(after_state)='object');
ALTER TABLE lumora.reservation_command_keys DROP CONSTRAINT reservation_command_keys_result_check,
  ADD CONSTRAINT reservation_command_keys_result_check CHECK(jsonb_typeof(result)='object');
ALTER TABLE lumora.fulfillment_command_keys DROP CONSTRAINT fulfillment_command_keys_result_check,
  ADD CONSTRAINT fulfillment_command_keys_result_check CHECK(jsonb_typeof(result)='object');

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM lumora.inventory_units WHERE code NOT IN ('ROTARY-001','ROTARY-002'))
     OR EXISTS (SELECT 1 FROM lumora.reservations)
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
    RAISE EXCEPTION 'Expanded inventory rollback requires untouched history; use forward repair';
  END IF;
END $$;
ALTER TABLE lumora.inventory_events DROP CONSTRAINT inventory_events_action_check,
  DROP CONSTRAINT inventory_events_check,
  ADD CONSTRAINT inventory_events_action_check CHECK(action IN ('CONDITION_CHANGED','MAINTENANCE_CREATED','MAINTENANCE_CANCELLED')),
  ADD CONSTRAINT inventory_events_check CHECK((action='CONDITION_CHANGED')=(maintenance_id IS NULL));
ALTER TABLE lumora.reservations DROP CONSTRAINT reservations_quantity_check,
  ADD CONSTRAINT reservations_quantity_check CHECK(quantity BETWEEN 1 AND 2);
ALTER TABLE lumora.inventory_units DROP CONSTRAINT inventory_units_code_check,
  ADD CONSTRAINT inventory_units_code_check CHECK(code IN ('ROTARY-001','ROTARY-002'));
ALTER TABLE lumora.reservation_events DROP CONSTRAINT reservation_events_before_state_check,
  ADD CONSTRAINT reservation_events_before_state_check CHECK(jsonb_typeof(before_state)='object' AND octet_length(before_state::text)<=16000);
ALTER TABLE lumora.reservation_events DROP CONSTRAINT reservation_events_after_state_check,
  ADD CONSTRAINT reservation_events_after_state_check CHECK(jsonb_typeof(after_state)='object' AND octet_length(after_state::text)<=16000);
ALTER TABLE lumora.reservation_command_keys DROP CONSTRAINT reservation_command_keys_result_check,
  ADD CONSTRAINT reservation_command_keys_result_check CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=16000);
ALTER TABLE lumora.fulfillment_command_keys DROP CONSTRAINT fulfillment_command_keys_result_check,
  ADD CONSTRAINT fulfillment_command_keys_result_check CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=16000);
DROP SEQUENCE lumora.inventory_unit_number_seq;
