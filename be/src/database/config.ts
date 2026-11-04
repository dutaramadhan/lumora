import { ConfigurationError } from '../config/environment.js';

export function loadDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const value = env.DATABASE_URL;
  try {
    if (!value) throw new Error();
    const url = new URL(value);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      url.pathname.length < 2
    ) {
      throw new Error();
    }
    return value;
  } catch {
    throw new ConfigurationError(['DATABASE_URL']);
  }
}
