import { loadEnvFile } from 'node:process';

try {
  try {
    // Node 22 watch on Linux attempts to watch even a missing file passed via
    // --env-file-if-exists. Load it in the watched child instead; exported env
    // still wins, and config-file changes require restarting the npm workflow.
    loadEnvFile(new URL('../../.env', import.meta.url));
  } catch (error) {
    if (!(
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ENOENT'
    ))
      throw error;
  }
  await import('../src/server.js');
} catch {
  console.error(JSON.stringify({ event: 'development_startup_failed' }));
  process.exitCode = 1;
}
