import pg from 'pg';

// Scoped to this pool, not global pg defaults. Keep scalar financial/date/time
// values as text: Number/Date would lose BIGINT or microsecond precision.
const exactTypes: pg.CustomTypesConfig = {
  getTypeParser(oid, format) {
    if (format !== 'binary' && [20, 1082, 1184].includes(oid)) {
      return (value: string) => value;
    }
    return pg.types.getTypeParser(oid, format);
  },
};

export function createDatabase(connectionString: string) {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 2000,
    idleTimeoutMillis: 10000,
    statement_timeout: 2000,
    query_timeout: 2500,
    options: '-c timezone=UTC -c DateStyle=ISO,YMD',
    types: exactTypes,
  });
  pool.on('error', () => {
    console.error(JSON.stringify({ event: 'database_pool_error' }));
  });
  let closing: Promise<void> | undefined;
  return {
    pool,
    async checkReady(): Promise<boolean> {
      if (closing) return false;
      try {
        await pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
    close(): Promise<void> {
      closing ??= pool.end();
      return closing;
    },
  };
}
