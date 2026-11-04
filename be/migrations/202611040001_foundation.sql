-- Up Migration
CREATE SCHEMA lumora;
COMMENT ON SCHEMA lumora IS 'Lumora application data; domain tables arrive through scoped migrations.';

-- Down Migration
-- No CASCADE: never erase future domain data during a foundation rollback.
DROP SCHEMA lumora;
