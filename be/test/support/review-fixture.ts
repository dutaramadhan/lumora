import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createManualFinanceFixture } from './manual-finance-fixture.js';
import { fakeMidtrans } from './snap-fixture.js';
import { createReviewService } from '../../src/modules/payments/review.service.js';
import { createReviewRouter } from '../../src/modules/payments/review.controller.js';
import { createAuthService } from '../../src/modules/auth/auth.service.js';
import { createAdminRouter } from '../../src/modules/auth/auth.controller.js';
import { startServer } from '../../src/lifecycle.js';
import { loadConfig } from '../../src/config/environment.js';

export async function createReviewFixture(gateway = false) {
  const f = await createManualFinanceFixture(gateway);
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const config = {
      publicOrigin: 'https://review.example.test',
      secureCookie: true,
      sessionSecret: 'review-synthetic-secret-longer-than-32-bytes',
    };
    const review = await createReviewService(
      f.db.pool,
      fakeMidtrans,
      f.adapter,
      f.allocator,
    );
    const router = createAdminRouter(
      await createAuthService(f.db.pool, config),
      config,
    );
    router.use(createReviewRouter(review));
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      async () => {},
      f.db.checkReady,
      router,
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    return {
      ...f,
      review,
      async late() {
        await f.db.pool.query(
          "BEGIN; UPDATE lumora.reservation_units SET allocation_state='RELEASED'; UPDATE lumora.reservations SET status='EXPIRED',version=version+1; COMMIT",
        );
        const result = await f.finance.receipt(
          f.owner,
          f.bookingId,
          f.receipt(),
          randomUUID(),
        );
        assert.equal(result.payment.status, 'PAID_NEEDS_REVIEW');
        return result.payment.id;
      },
      resolution(token: string, action = 'REBOOK') {
        return {
          action,
          expected_token: token,
          approved: true,
          reason: 'Synthetic explicit resolution',
          policy_reference: 'Synthetic operator approval only',
          reference: 'review-' + randomUUID(),
        };
      },
      async http(
        path = '',
        body?: unknown,
        role: 'OWNER' | 'ADMIN' | 'NONE' = 'OWNER',
        key = randomUUID(),
        extra: Record<string, string> = {},
      ) {
        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/admin/payment-review-cases${path}`,
          {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: config.publicOrigin,
              'Idempotency-Key': key,
              ...(role === 'NONE'
                ? {}
                : {
                    Cookie:
                      'lumora_admin=' +
                      (role === 'OWNER' ? f.ownerToken : f.adminToken),
                    'X-CSRF-Token': (role === 'OWNER' ? f.owner : f.admin)
                      .csrf_token,
                  }),
              ...extra,
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: AbortSignal.timeout(15000),
          },
        );
        return {
          status: response.status,
          body: await response.json(),
          headers: response.headers,
        };
      },
      async close() {
        await runtime!.shutdown();
        await f.close();
      },
    };
  } catch (error) {
    await runtime?.shutdown();
    await f.close();
    throw error;
  }
}
