export interface ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly shutdownTimeoutMs: number;
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly businessTimezone: 'Asia/Jakarta';
}

// Report names, never supplied values: environment variables can contain secrets.
export class ConfigurationError extends Error {
  constructor(readonly fields: readonly string[]) {
    super(`Invalid server configuration: ${fields.join(', ')}`);
    this.name = 'ConfigurationError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const errors: string[] = [];
  const portText = env.PORT ?? '';
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
    errors.push('PORT');
  }
  const host = env.HOST ?? '127.0.0.1';
  if (host.trim() !== host || host.length === 0 || /[\s/]/.test(host)) {
    errors.push('HOST');
  }
  const timeoutText = env.SHUTDOWN_TIMEOUT_MS ?? '10000';
  const shutdownTimeoutMs = Number(timeoutText);
  if (
    !/^\d+$/.test(timeoutText) ||
    shutdownTimeoutMs < 1 ||
    shutdownTimeoutMs > 60000
  ) {
    errors.push('SHUTDOWN_TIMEOUT_MS');
  }
  const nodeEnv = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    errors.push('NODE_ENV');
  }
  const businessTimezone = env.BUSINESS_TIMEZONE ?? 'Asia/Jakarta';
  if (businessTimezone !== 'Asia/Jakarta') errors.push('BUSINESS_TIMEZONE');
  if (errors.length > 0) throw new ConfigurationError(errors);
  return {
    port,
    host,
    shutdownTimeoutMs,
    nodeEnv: nodeEnv as ServerConfig['nodeEnv'],
    businessTimezone: 'Asia/Jakarta',
  };
}
