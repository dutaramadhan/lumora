import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createUserClient,
  UserApiError,
  userErrorMessage,
} from '../src/lib/api/users';

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'test@example.test',
  role: 'ADMIN',
  is_active: true,
  version: 1,
};
test('user client sends same-origin uncached cookies/CSRF and decodes only explicit safe fields', async () => {
  const client = createUserClient(async (input, init) => {
    assert.equal(input, `/api/admin/users/${user.id}`);
    assert.equal(init?.method, 'PATCH');
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.equal(
      (init?.headers as Record<string, string>)['X-CSRF-Token'],
      'a'.repeat(64),
    );
    assert.deepEqual(JSON.parse(String(init?.body)), {
      email: user.email,
      role: 'ADMIN',
      version: 1,
      is_active: false,
    });
    return Response.json({
      data: { user: { ...user, password_hash: 'must-not-forward' } },
    });
  });
  assert.deepEqual(
    await client.save(
      { email: user.email, role: 'ADMIN', version: 1, is_active: false },
      'a'.repeat(64),
      user.id,
    ),
    user,
  );
});
test('user client validates session, collection and user response shapes', async () => {
  for (const payload of [
    { data: { user: { id: 'x', role: 'ROOT' }, csrf_token: 'a'.repeat(64) } },
    { data: { user: { id: 'x', role: 'OWNER' }, csrf_token: 'bad' } },
  ])
    await assert.rejects(
      createUserClient(async () => Response.json(payload)).me(),
      TypeError,
    );
  const good = createUserClient(async () =>
    Response.json({
      data: { items: [user] },
      meta: { pagination: { page: 1, page_size: 20, total: 1 } },
    }),
  );
  assert.deepEqual(await good.list(1), { items: [user], total: 1 });
  await assert.rejects(good.list(-1), TypeError);
  await assert.rejects(
    good.save({ email: user.email, role: 'ADMIN' }, 'csrf', '../../elsewhere'),
    TypeError,
  );
  for (const payload of [
    {
      data: { items: [{ ...user, version: 0 }] },
      meta: { pagination: { page: 1, page_size: 20, total: 1 } },
    },
    {
      data: { items: [] },
      meta: { pagination: { page: 1, page_size: 20, total: '1' } },
    },
  ])
    await assert.rejects(
      createUserClient(async () => Response.json(payload)).list(1),
      TypeError,
    );
});
test('user errors present safe Indonesian recovery guidance without raw backend details', async () => {
  const client = createUserClient(async () =>
    Response.json(
      { error: { code: 'LAST_ACTIVE_OWNER', message: 'private detail' } },
      { status: 409 },
    ),
  );
  await assert.rejects(client.list(1), (error: unknown) => {
    assert.ok(error instanceof UserApiError);
    assert.equal(error.code, 'LAST_ACTIVE_OWNER');
    assert.match(userErrorMessage(error), /Owner aktif terakhir/);
    assert.doesNotMatch(userErrorMessage(error), /private detail/);
    return true;
  });
  assert.match(
    userErrorMessage(new UserApiError(401, 'AUTHENTICATION_REQUIRED')),
    /masuk kembali/,
  );
  assert.match(
    userErrorMessage(new UserApiError(403, 'ACCESS_DENIED')),
    /Hanya Owner/,
  );
  assert.match(
    userErrorMessage(new UserApiError(409, 'USER_VERSION_CONFLICT')),
    /Muat ulang/,
  );
  assert.match(userErrorMessage(new TypeError('private detail')), /koneksi/);
});
