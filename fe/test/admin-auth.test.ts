import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_AUTH_EVENT,
  AdminApiError,
  advanceAdminRequestContext,
  createAdminAuthClient,
  createAdminTransport,
} from '../src/lib/api/admin';
import { adminSections, canVisitAdmin } from '../src/lib/admin-navigation';
const id = '11111111-1111-4111-8111-111111111111';
const csrf = 'a'.repeat(64);
test('auth transport uses exact same-origin JSON/cookies, no caching/redirects, and minimal decoded identity', async () => {
  const client = createAdminAuthClient(async (path, init) => {
    assert.equal(path, '/api/admin/auth/login');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.equal(
      (init?.headers as Record<string, string>)['X-CSRF-Token'],
      undefined,
    );
    assert.equal((init?.headers as Record<string, string>).Origin, undefined);
    assert.ok(init?.signal);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      email: 'owner@example.test',
      password: 'private-password',
    });
    return Response.json({
      data: {
        user: { id, role: 'OWNER', password_hash: 'private' },
        csrf_token: csrf,
        cookie: 'private',
      },
    });
  });
  assert.deepEqual(
    await client.login('owner@example.test', 'private-password'),
    { id, role: 'OWNER', csrf },
  );
});
test('logout requires a validated CSRF context and acknowledges only explicit logged_out true', async () => {
  const client = createAdminAuthClient(async (path, init) => {
    assert.equal(path, '/api/admin/auth/logout');
    assert.equal(
      (init?.headers as Record<string, string>)['X-CSRF-Token'],
      csrf,
    );
    return Response.json({ data: { logged_out: true } });
  });
  await client.logout(csrf);
  await assert.rejects(client.logout('bad'), TypeError);
  await assert.rejects(
    createAdminAuthClient(async () =>
      Response.json({ data: { logged_out: false } }),
    ).logout(csrf),
    TypeError,
  );
});
test('malformed session DTOs and failed HTTP responses never expose private backend values', async () => {
  for (const data of [
    { user: { id, role: 'ROOT' }, csrf_token: csrf },
    { user: { id, role: 'OWNER' }, csrf_token: 'bad' },
    { user: null, csrf_token: csrf },
  ])
    await assert.rejects(
      createAdminAuthClient(async () => Response.json({ data })).me(),
      TypeError,
    );
  const client = createAdminAuthClient(async () =>
    Response.json(
      { error: { code: 'RATE_LIMITED', message: 'private backend stack' } },
      { status: 429, headers: { 'Retry-After': '900' } },
    ),
  );
  await assert.rejects(
    client.login('a@example.test', 'secret'),
    (error: unknown) => {
      assert.ok(error instanceof AdminApiError);
      assert.equal(error.retryAfter, 900);
      assert.equal(error.code, 'RATE_LIMITED');
      assert.doesNotMatch(error.message, /private backend stack|secret/);
      return true;
    },
  );
});
test('admin requests reject escaped paths and honor caller cancellation', async () => {
  const controller = new AbortController();
  controller.abort();
  const request = createAdminTransport(async (_path, init) => {
    assert.equal(init?.signal?.aborted, true);
    throw new DOMException('Aborted', 'AbortError');
  });
  await assert.rejects(
    request('/api/admin/me', { signal: controller.signal }),
    { name: 'AbortError' },
  );
  for (const path of [
    '/api/admin/../../outside',
    '/api/admin/\\example.test',
    '/api/admin/%2e%2e/me',
  ])
    await assert.rejects(request(path as `/api/admin/${string}`), TypeError);
});
test('stale authorization responses cannot invalidate a newly established session', async () => {
  const target = new EventTarget();
  let events = 0;
  target.addEventListener(ADMIN_AUTH_EVENT, () => events++);
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: target,
  });
  try {
    let release: (response: Response) => void = () => {};
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const request = createAdminTransport(async () => gate);
    const stale = request('/api/admin/users');
    advanceAdminRequestContext();
    release(
      Response.json(
        { error: { code: 'AUTHENTICATION_REQUIRED' } },
        { status: 401 },
      ),
    );
    await assert.rejects(stale, AdminApiError);
    assert.equal(events, 0);
    await assert.rejects(
      createAdminTransport(async () =>
        Response.json({ error: { code: 'CSRF_INVALID' } }, { status: 403 }),
      )('/api/admin/users'),
      AdminApiError,
    );
    assert.equal(events, 1);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});
test('admin navigation covers the required areas with Owner-only sections', () => {
  for (const path of [
    '/admin',
    '/admin/reservations',
    '/admin/calendar',
    '/admin/inventory',
    '/admin/payments',
    '/admin/deliveries',
    '/admin/returns',
    '/admin/customers',
    '/admin/expenses',
  ]) {
    assert.ok(adminSections.some((section) => section.href === path));
    assert.equal(canVisitAdmin(path, 'ADMIN'), true);
  }
  for (const path of [
    '/admin/products',
    '/admin/reports',
    '/admin/settings',
    '/admin/settings/users',
  ]) {
    assert.equal(canVisitAdmin(path, 'ADMIN'), false);
    assert.equal(canVisitAdmin(path, 'OWNER'), true);
  }
});
