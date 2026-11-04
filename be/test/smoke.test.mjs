import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createTestDatabase } from './database-harness.js';
import { migrate } from '../scripts/migration-runner.js';

const cwd = fileURLToPath(new URL('../', import.meta.url));

test('compiled entry rejects missing config without logging secret values', () => {
  const result = spawnSync(process.execPath, ['dist/server.js'], {
    cwd,
    env: {
      ...process.env,
      PORT: '',
      SESSION_SECRET: 'smoke-secret-do-not-log',
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /configuration_invalid/);
  assert.doesNotMatch(result.stderr + result.stdout, /smoke-secret-do-not-log/);
});

test('compiled entry fails closed when PostgreSQL is unreachable', () => {
  const result = spawnSync(process.execPath, ['dist/server.js'], {
    cwd,
    env: {
      ...process.env,
      PORT: '3001',
      PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
      SESSION_SECRET: 'test-only-session-secret-at-least-32-bytes',
      DATABASE_URL:
        'postgresql://smoke-secret:private-password@127.0.0.1:1/missing',
    },
    encoding: 'utf8',
    timeout: 7000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /startup_failed/);
  assert.doesNotMatch(
    result.stderr + result.stdout,
    /smoke-secret|private-password/,
  );
});

test(
  'compiled server entry starts and serves health',
  { timeout: 10000 },
  async (context) => {
    const isolated = await createTestDatabase();
    context.after(() => isolated.drop());
    await migrate(isolated.url);
    const probe = createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const address = probe.address();
    assert.ok(address && typeof address !== 'string');
    await new Promise((resolve, reject) =>
      probe.close((error) => (error ? reject(error) : resolve(undefined))),
    );

    const child = spawn(process.execPath, ['dist/server.js'], {
      cwd,
      env: {
        ...process.env,
        PORT: String(address.port),
        HOST: '127.0.0.1',
        NODE_ENV: 'test',
        DATABASE_URL: isolated.url,
        PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
        SESSION_SECRET: 'test-only-session-secret-at-least-32-bytes',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = once(child, 'exit');
    let output = '';
    const errors = [];
    child.stderr.on('data', (chunk) => errors.push(String(chunk)));
    try {
      await new Promise((resolve, reject) => {
        const deadline = setTimeout(
          () => reject(new Error('Startup timed out')),
          5000,
        );
        child.once('error', (error) => {
          clearTimeout(deadline);
          reject(error);
        });
        child.once('exit', () => {
          clearTimeout(deadline);
          reject(new Error(errors.join('')));
        });
        child.stdout.on('data', (chunk) => {
          output += String(chunk);
          if (output.includes('server_listening')) {
            clearTimeout(deadline);
            resolve(undefined);
          }
        });
      });
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/health`,
        { signal: AbortSignal.timeout(3000) },
      );
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'ready' });
    } finally {
      // Windows child.kill terminates directly; graceful drain/cleanup is exercised
      // portably through the same runtime.shutdown path in lifecycle.test.ts.
      child.kill('SIGTERM');
      const [code] = await exited;
      if (process.platform !== 'win32') assert.equal(code, 0, errors.join(''));
    }
  },
);
