-- Up Migration
ALTER TABLE lumora.users ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
ALTER TABLE lumora.activity_logs ADD COLUMN access_change jsonb
  CHECK (access_change IS NULL OR (jsonb_typeof(access_change) = 'object' AND octet_length(access_change::text) <= 1024));

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM lumora.users)
    OR EXISTS (SELECT 1 FROM lumora.admin_sessions)
    OR EXISTS (SELECT 1 FROM lumora.login_rate_limits)
    OR EXISTS (SELECT 1 FROM lumora.activity_logs)
    OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'lumora'
      AND tablename NOT IN ('users', 'admin_sessions', 'login_rate_limits', 'activity_logs'))
  THEN RAISE EXCEPTION 'User access rollback requires an empty foundation; use a forward repair';
  END IF;
END $$;
ALTER TABLE lumora.users DROP COLUMN version;
ALTER TABLE lumora.activity_logs DROP COLUMN access_change;
