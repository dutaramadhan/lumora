import { createServer } from 'node:http';
import type { Express, Router } from 'express';
import { createApp } from './app.js';
import type { ServerConfig } from './config/environment.js';
import {
  createHealthService,
  type HealthService,
} from './modules/health/health.service.js';

export async function startServer(
  config: ServerConfig,
  closeResources: () => Promise<void> = async () => {},
  checkDependency: () => Promise<boolean> = async () => true,
  adminRouter?: Router,
  publicCatalog?: Router,
  publicMedia?: Router,
  availability?: Router,
  checkout?: Router,
  booking?: Router,
  webhooks?: Router,
  payments?: Router,
) {
  const health = createHealthService(checkDependency);
  return listen(
    config,
    createApp(
      health,
      adminRouter,
      publicCatalog,
      publicMedia,
      availability,
      checkout,
      booking,
      webhooks,
      payments,
    ),
    health,
    closeResources,
  );
}

export async function listen(
  config: ServerConfig,
  app: Express,
  health: HealthService,
  closeResources: () => Promise<void>,
) {
  const server = createServer(app);
  // Bound incomplete requests even before application-level input validation exists.
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      server.once('error', onError);
      server.listen(config.port, config.host, () => {
        server.removeListener('error', onError);
        resolve();
      });
    });
  } catch (error) {
    await closeResources();
    throw error;
  }
  health.markReady();

  let closing: Promise<void> | undefined;
  function shutdown(): Promise<void> {
    if (closing) return closing;
    health.markStopping();
    closing = (async () => {
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        deadline = setTimeout(() => {
          server.closeAllConnections();
          reject(new Error('SHUTDOWN_TIMEOUT'));
        }, config.shutdownTimeoutMs);
      });
      try {
        await Promise.race([
          (async () => {
            try {
              await new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
              });
            } finally {
              await closeResources();
            }
          })(),
          timeout,
        ]);
      } finally {
        clearTimeout(deadline);
      }
    })();
    return closing;
  }
  return { server, health, shutdown };
}
