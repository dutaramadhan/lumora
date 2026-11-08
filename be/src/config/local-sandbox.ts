import type { Pool } from 'pg';
import { ConfigurationError } from './environment.js';
import { loadMidtransSandboxConfig } from '../modules/payments/midtrans.config.js';

export function sandboxDatabaseUrl(value: string) {
  const url = new URL(value);
  url.pathname = '/lumora_sandbox';
  return url.href;
}
export function validateLocalSandbox(env: NodeJS.ProcessEnv) {
  const invalid = () => {
    throw new ConfigurationError(['LUMORA_LOCAL_SANDBOX']);
  };
  let url: URL, origin: URL;
  try {
    url = new URL(env.DATABASE_URL!);
    origin = new URL(env.PUBLIC_ORIGIN!);
  } catch {
    return invalid();
  }
  const marked = /^\/lumora_(?:test_[a-f0-9]{32}_)?sandbox$/.test(url.pathname);
  if (
    env.LUMORA_LOCAL_SANDBOX !== undefined &&
    env.LUMORA_LOCAL_SANDBOX !== 'true'
  )
    return invalid();
  if (!env.LUMORA_LOCAL_SANDBOX) {
    if (marked) return invalid();
    return false;
  }
  if (
    env.NODE_ENV !== 'development' ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['http:', 'https:'].includes(origin.protocol) ||
    !marked ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname) ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    (origin.pathname !== '/' && origin.pathname !== '') ||
    (env.HOST ?? '127.0.0.1') !== '127.0.0.1' ||
    !loadMidtransSandboxConfig(env)
  )
    return invalid();
  return true;
}
export async function assertSandboxDatabase(pool: Pool) {
  const row = (
    await pool.query(
      "SELECT current_database() name,to_regclass('lumora.local_sandbox_guard') marker",
    )
  ).rows[0];
  if (
    !/^lumora_(?:test_[a-f0-9]{32}_)?sandbox$/.test(row.name) ||
    !row.marker ||
    !(
      await pool.query(
        'SELECT ready FROM lumora.local_sandbox_guard WHERE id=true',
      )
    ).rows[0]?.ready
  )
    throw new ConfigurationError(['LOCAL_SANDBOX_DATABASE_REQUIRED']);
}
