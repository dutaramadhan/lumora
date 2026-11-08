// Test-only process harness. No env/HTTP switch exposes synthetic scheduling in
// the real server. Each worker owns an independent pool and the actual routers.
import assert from 'node:assert/strict';
import { createDatabase } from '../../src/database/pool.js';
import { createAllocationService } from '../../src/modules/inventory/allocation.service.js';
import { createInventoryService } from '../../src/modules/inventory/inventory.service.js';
import { createInventoryRouter } from '../../src/modules/inventory/inventory.controller.js';
import { createAuthService } from '../../src/modules/auth/auth.service.js';
import { createAdminRouter } from '../../src/modules/auth/auth.controller.js';
import { createCheckoutService } from '../../src/modules/reservations/checkout.service.js';
import { createCheckoutRouter } from '../../src/modules/reservations/checkout.controller.js';
import { startServer } from '../../src/lifecycle.js';
import { loadConfig } from '../../src/config/environment.js';

process.once('message', (message: { url: string; label: string }) => {
  void start(message).catch(() => {
    process.send?.({ error: 'worker_start_failed' });
    process.exitCode = 1;
    process.disconnect();
  });
});
async function start(message: { url: string; label: string }) {
  assert.equal(process.env.NODE_ENV, 'test');
  const url = new URL(message.url);
  assert.match(url.pathname, /^\/lumora_test_[a-f0-9]{32}$/);
  assert.match(message.label, /^contention-[ab]$/);
  url.searchParams.set('application_name', message.label);
  const db = createDatabase(url.toString());
  try {
    const config = {
      publicOrigin: 'https://contention.example.test',
      secureCookie: true,
      sessionSecret: 'contention-test-only-secret-at-least-32-bytes',
    };
    const allocator = createAllocationService(db.pool, {
      purpose: 'SYNTHETIC',
      turnaround_days: 0,
      allow_future_unreturned: false,
    });
    const admin = createAdminRouter(
      await createAuthService(db.pool, config),
      config,
    );
    admin.use(
      '/inventory',
      createInventoryRouter(await createInventoryService(db.pool, allocator)),
    );
    const runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      db.close,
      db.checkReady,
      admin,
      undefined,
      undefined,
      undefined,
      createCheckoutRouter(
        await createCheckoutService(db.pool, allocator),
        config,
      ),
    );
    process.once('message', () => {
      void runtime.shutdown().then(
        () => {
          process.disconnect();
        },
        () => {
          process.exitCode = 1;
          process.disconnect();
        },
      );
    });
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    process.send?.({ port: address.port, pid: process.pid });
  } catch (error) {
    await db.close();
    throw error;
  }
}
