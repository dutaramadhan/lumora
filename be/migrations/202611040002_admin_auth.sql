-- Up Migration
CREATE TABLE lumora.users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('ADMIN', 'OWNER')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE lumora.admin_sessions (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES lumora.users(id),
  csrf_token char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX admin_sessions_user_idx ON lumora.admin_sessions(user_id);
CREATE INDEX admin_sessions_expiry_idx ON lumora.admin_sessions(expires_at);
CREATE TABLE lumora.login_rate_limits (
  bucket_hash text PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0)
);
CREATE INDEX login_rate_limits_window_idx ON lumora.login_rate_limits(window_started_at);
CREATE TABLE lumora.activity_logs (
  id uuid PRIMARY KEY,
  actor_id uuid REFERENCES lumora.users(id),
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
  object_type text NOT NULL CHECK (length(object_type) BETWEEN 1 AND 40),
  object_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

-- Down Migration
-- Foundation rollback is allowed only before any auth or later-domain data exists.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM lumora.users)
    OR EXISTS (SELECT 1 FROM lumora.admin_sessions)
    OR EXISTS (SELECT 1 FROM lumora.login_rate_limits)
    OR EXISTS (SELECT 1 FROM lumora.activity_logs)
    OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'lumora'
      AND tablename NOT IN ('users', 'admin_sessions', 'login_rate_limits', 'activity_logs'))
  THEN RAISE EXCEPTION 'Auth rollback requires an empty foundation; use a forward repair';
  END IF;
END $$;
DROP TABLE lumora.admin_sessions;
DROP TABLE lumora.login_rate_limits;
DROP TABLE lumora.activity_logs;
DROP TABLE lumora.users;
