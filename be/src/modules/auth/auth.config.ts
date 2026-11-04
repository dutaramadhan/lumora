import { ConfigurationError } from '../../config/environment.js';

export interface AuthConfig {
  publicOrigin: string;
  sessionSecret: string;
  secureCookie: boolean;
}

export function loadAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  const fields: string[] = [];
  let origin = '';
  try {
    const url = new URL(env.PUBLIC_ORIGIN ?? '');
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/' ||
      (env.NODE_ENV === 'production' && url.protocol !== 'https:')
    )
      throw new Error();
    origin = url.origin;
  } catch {
    fields.push('PUBLIC_ORIGIN');
  }
  const sessionSecret = env.SESSION_SECRET ?? '';
  if (Buffer.byteLength(sessionSecret) < 32) fields.push('SESSION_SECRET');
  if (fields.length) throw new ConfigurationError(fields);
  return {
    publicOrigin: origin,
    sessionSecret,
    secureCookie: env.NODE_ENV === 'production',
  };
}
