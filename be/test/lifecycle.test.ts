import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import test from 'node:test';
import { loadConfig } from '../src/config/environment.js';
import { startServer } from '../src/lifecycle.js';

const config = { ...loadConfig({ PORT: '3001' }), port: 0 };

test('shutdown stops readiness, closes listener and awaits resources exactly once', async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let closed = 0;
  const runtime = await startServer(config, async () => {
    closed++;
    await gate;
  });
  const first = runtime.shutdown();
  assert.equal(runtime.shutdown(), first);
  assert.equal(runtime.health.isReady(), false);
  release();
  await first;
  assert.equal(closed, 1);
  assert.equal(runtime.server.listening, false);
});

test('failed startup closes resources and does not leak config', async () => {
  const first = await startServer(config);
  try {
    const address = first.server.address();
    assert.ok(address && typeof address !== 'string');
    let closed = false;
    await assert.rejects(
      startServer({ ...config, port: address.port }, async () => {
        closed = true;
      }),
      { code: 'EADDRINUSE' },
    );
    assert.equal(closed, true);
  } finally {
    await first.shutdown();
  }
});

test('shutdown rejects cleanup failure', async () => {
  const runtime = await startServer(config, async () => {
    throw new Error('cleanup failed');
  });
  await assert.rejects(runtime.shutdown(), /cleanup failed/);
  assert.equal(runtime.server.listening, false);
});

test('shutdown deadline bounds stalled resource cleanup', async () => {
  const runtime = await startServer(
    { ...config, shutdownTimeoutMs: 30 },
    () => new Promise(() => {}),
  );
  await assert.rejects(runtime.shutdown(), /SHUTDOWN_TIMEOUT/);
  assert.equal(runtime.server.listening, false);
});

test('shutdown deadline destroys unfinished HTTP connections', async (context) => {
  let closed = false;
  const runtime = await startServer(
    { ...config, shutdownTimeoutMs: 100 },
    async () => {
      closed = true;
    },
  );
  const address = runtime.server.address();
  assert.ok(address && typeof address !== 'string');
  const socket = createConnection(address.port, '127.0.0.1');
  socket.on('error', () => {});
  context.after(async () => {
    socket.destroy();
    await runtime.shutdown().catch(() => {});
  });
  const ended = new Promise<void>((resolve) =>
    socket.once('close', () => resolve()),
  );
  await once(socket, 'connect', { signal: AbortSignal.timeout(3000) });
  socket.write('GET /api/health HTTP/1.1\r\nHost: localhost\r\n');
  await assert.rejects(runtime.shutdown(), /SHUTDOWN_TIMEOUT/);
  await ended;
  // Closing sockets completes server.close; its finally block closes resources.
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(closed, true);
});
