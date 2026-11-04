import assert from 'node:assert/strict';
import test from 'node:test';
import { startServer } from '../src/lifecycle.js';
import { loadConfig } from '../src/config/environment.js';

test('health exposes lifecycle readiness without configuration or business routes', async () => {
  const runtime = await startServer({
    ...loadConfig({ PORT: '3001' }),
    port: 0,
  });
  try {
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const ready = await fetch(`${base}/api/health`);
    assert.equal(ready.status, 200);
    assert.equal(ready.headers.get('cache-control'), 'no-store');
    assert.equal(ready.headers.get('x-powered-by'), null);
    assert.deepEqual(await ready.json(), { status: 'ready' });
    runtime.health.markStopping();
    const stopping = await fetch(`${base}/api/health`);
    assert.equal(stopping.status, 503);
    assert.deepEqual(await stopping.json(), { status: 'not_ready' });
    for (const path of ['/api/reservations', '/api/products/example', '/']) {
      const missing = await fetch(base + path);
      assert.equal(missing.status, 404);
      assert.deepEqual(await missing.json(), { error: { code: 'NOT_FOUND' } });
    }
  } finally {
    await runtime.shutdown();
  }
});
