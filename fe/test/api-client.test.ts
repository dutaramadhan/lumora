import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, createApiClient } from '../src/lib/api/client';

function decodeHealth(value: unknown) {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('status' in value) ||
    value.status !== 'ready'
  ) {
    throw new TypeError('Unexpected health response');
  }
  return { status: value.status };
}

test('API client uses a same-origin uncached request and explicit response decoder', async () => {
  const abort = new AbortController();
  const client = createApiClient(async (input, init) => {
    assert.equal(input, '/api/health');
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.signal, abort.signal);
    return Response.json({ status: 'ready' });
  });
  assert.deepEqual(
    await client.get('/api/health', decodeHealth, abort.signal),
    { status: 'ready' },
  );
});

test('HTTP failures do not expose backend response bodies', async () => {
  const client = createApiClient(
    async () => new Response('private internal detail', { status: 503 }),
  );
  await assert.rejects(
    client.get('/api/health', decodeHealth),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 503);
      assert.doesNotMatch(error.message, /private internal detail/);
      return true;
    },
  );
});

test('invalid JSON shapes and network failures cannot produce a success value', async () => {
  const invalid = createApiClient(async () =>
    Response.json({ status: 'invented' }),
  );
  await assert.rejects(
    invalid.get('/api/health', decodeHealth),
    /Unexpected health response/,
  );
  const network = createApiClient(async () => {
    throw new TypeError('network failed');
  });
  await assert.rejects(
    network.get('/api/health', decodeHealth),
    /network failed/,
  );
});

test('API client rejects paths escaping the backend namespace before fetching', async () => {
  const client = createApiClient(async () => {
    assert.fail('must not fetch');
  });
  await assert.rejects(client.get('/api/../admin', decodeHealth), TypeError);
  await assert.rejects(
    client.get('/api/%2e%2e/admin', decodeHealth),
    TypeError,
  );
  await assert.rejects(
    client.get('/api/\\example.com', decodeHealth),
    TypeError,
  );
});
