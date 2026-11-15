import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createTestDatabase } from '../database-harness.js';
import { createDatabase } from '../../src/database/pool.js';
import { migrate } from '../../scripts/migration-runner.js';
import { createCatalogService } from '../../src/modules/catalog/catalog.service.js';
import { createBusinessConfigService } from '../../src/modules/catalog/business-config.service.js';
import { digestSession } from '../../src/modules/auth/auth.service.js';
import type { AdminSession } from '../../src/modules/auth/auth.types.js';
import { createAllocationService } from '../../src/modules/inventory/allocation.service.js';
import { createCheckoutService } from '../../src/modules/reservations/checkout.service.js';
import { createCheckoutRouter } from '../../src/modules/reservations/checkout.controller.js';
import { createSnapService } from '../../src/modules/payments/snap.service.js';
import { createMidtransSandboxAdapter } from '../../src/modules/payments/midtrans.adapter.js';
import { createNotificationService } from '../../src/modules/payments/notification.service.js';
import { createMidtransNotificationRouter } from '../../src/modules/payments/notification.controller.js';
import type { MidtransSandboxConfig } from '../../src/modules/payments/midtrans.config.js';
import { startServer } from '../../src/lifecycle.js';
import { loadConfig } from '../../src/config/environment.js';

export const product = '23000000-0000-4000-8000-000000000001';
export const fakeMidtrans: MidtransSandboxConfig = {
  serverKey: 'SB-Mid-server-synthetic-test-only-key',
  merchantId: 'SYNTHETIC-MERCHANT',
  methods: ['bca_va'],
};
export async function createSnapFixture(
  fetcher: typeof fetch,
  config = fakeMidtrans,
  timeoutMs = 5000,
) {
  assert.notEqual(process.env.NODE_ENV, 'production');
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url);
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    await migrate(isolated.url);
    const actor = randomUUID(),
      token = randomBytes(32).toString('hex'),
      csrf = randomBytes(32).toString('hex');
    await db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'snap-fixture@example.test','not-a-login-credential','OWNER')",
      [actor],
    );
    await db.pool.query(
      "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '8 hours')",
      [digestSession(token), actor, csrf],
    );
    const session: AdminSession = {
      user_id: actor,
      role: 'OWNER',
      token_hash: digestSession(token),
      csrf_token: csrf,
    };
    const settings = await createBusinessConfigService(db.pool),
      catalog = await createCatalogService(db.pool, settings);
    const content = await catalog.update(session, 'standing-rotary-premium', {
      version: 1,
      name: 'Synthetic Snap integration fixture',
    });
    await catalog.publish(session, 'standing-rotary-premium', {
      version: content.version,
      revision_id: content.draft.id,
      approved: true,
    });
    const current = await settings.get(session);
    const draft = await settings.update(session, {
      version: current.version,
      configuration: {
        purpose: 'PRODUCTION',
        min_days: 1,
        max_days: 4,
        dp_percent: 50,
        deposit_per_unit: '401',
        pickup_enabled: true,
        rates: [1, 2, 3, 4].map((days) => ({ days, amount: '10000' })),
        regions: [],
        terms: {
          rental: 'Synthetic only',
          deposit: 'Synthetic only',
          cancellation: 'Synthetic only',
          privacy: 'Synthetic only',
        },
      },
    });
    // This contract label/approval exists only in a unique disposable test DB.
    const approved = await settings.approve(session, {
      version: draft.version,
      revision_id: draft.draft.id,
      approved: true,
    });
    await db.pool.query(
      "UPDATE lumora.inventory_units SET is_active=true,condition='GOOD'",
    );
    const allocator = createAllocationService(db.pool, {
      purpose: 'SYNTHETIC',
      turnaround_days: 0,
      allow_future_unreturned: false,
    });
    const adapter = createMidtransSandboxAdapter(config, fetcher, timeoutMs),
      snap = await createSnapService(db.pool, config, adapter);
    const service = await createCheckoutService(db.pool, allocator, snap);
    const origin = 'https://snap.example.test';
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      db.close,
      db.checkReady,
      undefined,
      undefined,
      undefined,
      undefined,
      createCheckoutRouter(service, {
        publicOrigin: origin,
        secureCookie: true,
        sessionSecret: 'snap-test-only-secret-longer-than-32-bytes',
      }),
      undefined,
      createMidtransNotificationRouter(
        createNotificationService(db.pool, config, adapter, allocator),
      ),
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const input = (quantity = 1) => ({
      product_slug: 'standing-rotary-premium',
      rental_start: '2090-11-05',
      rental_end: '2090-11-06',
      quantity,
      customer: { full_name: 'Synthetic Snap guest', whatsapp: '081111111111' },
      event: { date: '2090-11-05' },
      fulfillment: { type: 'PICKUP' },
      payment_choice: 'DP',
      accepted_terms_version: approved.published_revision,
    });
    return {
      db,
      isolated,
      allocator,
      snap,
      service,
      session,
      input,
      async notify(
        body: unknown,
        headers: Record<string, string> = {
          'Content-Type': 'application/json',
        },
      ) {
        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/webhooks/midtrans`,
          {
            method: 'POST',
            headers,
            body: typeof body === 'string' ? body : JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
          },
        );
        return {
          status: response.status,
          body: await response.json(),
          headers: response.headers,
        };
      },
      async post(body: unknown = input(), key = randomUUID()) {
        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/reservations/checkout`,
          {
            method: 'POST',
            headers: {
              Origin: origin,
              'Content-Type': 'application/json',
              'Idempotency-Key': key,
            },
            body: JSON.stringify(body),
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
        await isolated.drop();
      },
    };
  } catch (error) {
    if (runtime) await runtime.shutdown();
    else await db.close();
    await isolated.drop();
    throw error;
  }
}
