import { ConfigurationError, loadConfig } from './config/environment.js';
import { startServer } from './lifecycle.js';
import { loadDatabaseUrl } from './database/config.js';
import { createDatabase } from './database/pool.js';

let database: ReturnType<typeof createDatabase> | undefined;

try {
  const config = loadConfig(process.env);
  database = createDatabase(loadDatabaseUrl(process.env));
  if (!(await database.checkReady())) throw new Error('DATABASE_UNAVAILABLE');
  const runtime = await startServer(
    config,
    database.close,
    database.checkReady,
  );
  console.info(JSON.stringify({ event: 'server_listening' }));

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void runtime.shutdown().then(
      () => {
        console.info(JSON.stringify({ event: 'server_stopped' }));
      },
      () => {
        console.error(JSON.stringify({ event: 'shutdown_failed' }));
        // A failed/blocked resource cleanup must not keep the process alive forever.
        process.exit(1);
      },
    );
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  await database?.close().catch(() => {});
  const message =
    error instanceof ConfigurationError
      ? { event: 'configuration_invalid', fields: error.fields }
      : { event: 'startup_failed' };
  console.error(JSON.stringify(message));
  process.exitCode = 1;
}
