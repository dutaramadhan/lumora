import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createManualFinanceFixture } from './manual-finance-fixture.js';
import { createAdminReservationService } from '../../src/modules/reservations/admin-reservation.service.js';
import { createAdminReservationRouter } from '../../src/modules/reservations/admin-reservation.controller.js';
import { createAuthService } from '../../src/modules/auth/auth.service.js';
import { createAdminRouter } from '../../src/modules/auth/auth.controller.js';
import { startServer } from '../../src/lifecycle.js';
import { loadConfig } from '../../src/config/environment.js';
import { createOperationalService } from '../../src/modules/reservations/operational.service.js';
import { createOperationalRouter } from '../../src/modules/reservations/operational.controller.js';
import { createInventoryService } from '../../src/modules/inventory/inventory.service.js';
import { createInventoryRouter } from '../../src/modules/inventory/inventory.controller.js';
import { createDepositService } from '../../src/modules/finance/deposit.service.js';
import { createDepositRouter } from '../../src/modules/finance/deposit.controller.js';
import { createFulfillmentService } from '../../src/modules/operations/fulfillment.service.js';
import { createFulfillmentRouter } from '../../src/modules/operations/fulfillment.controller.js';
import type { HandoffWindowFixture } from '../../src/modules/operations/fulfillment.validation.js';
import { createManualFinanceRouter } from '../../src/modules/payments/manual.controller.js';
import { createReturnsRepository } from '../../src/modules/operations/returns.repository.js';
import { createReturnsRouter } from '../../src/modules/operations/returns.controller.js';
import { createExpenseRouter } from '../../src/modules/finance/expense.controller.js';
import { createReportRouter } from '../../src/modules/finance/report.controller.js';

export async function createAdminReservationFixture(
  window?: HandoffWindowFixture,
) {
  const f = await createManualFinanceFixture();
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const service = await createAdminReservationService(
      f.db.pool,
      f.allocator,
      { purpose: 'SYNTHETIC', same_duration_no_price_change: true },
    );
    const config = {
      publicOrigin: 'https://reservations.example.test',
      secureCookie: true,
      sessionSecret: 'synthetic-admin-reservation-secret-more-than-32-bytes',
    };
    const auth = await createAuthService(f.db.pool, config),
      router = createAdminRouter(auth, config);
    const reads = await createOperationalService(f.db.pool, {
      purpose: 'SYNTHETIC',
      turnaround_days: 0,
      allow_future_unreturned: false,
    });
    router.use(createOperationalRouter(reads));
    router.use(await createExpenseRouter(f.db.pool));
    router.use(createReportRouter(f.db.pool));
    router.use(
      '/inventory',
      createInventoryRouter(
        await createInventoryService(f.db.pool, f.allocator),
      ),
    );
    router.use(createAdminReservationRouter(service));
    router.use(
      createDepositRouter(await createDepositService(f.db.pool, f.allocator)),
    );
    router.use(createManualFinanceRouter(f.finance));
    router.use(
      createReturnsRouter(
        await createReturnsRepository(f.db.pool, f.allocator),
      ),
    );
    router.use(
      createFulfillmentRouter(
        await createFulfillmentService(f.db.pool, f.allocator, window),
      ),
    );
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      async () => {},
      f.db.checkReady,
      router,
    );
    const addr = runtime.server.address();
    assert.ok(addr && typeof addr !== 'string');
    return {
      ...f,
      service,
      reads,
      async getAdmin(
        path: string,
        role: 'OWNER' | 'ADMIN' | 'NONE' = 'ADMIN',
        headers: Record<string, string> = {},
      ) {
        const r = await fetch(
          `http://127.0.0.1:${addr.port}/api/admin${path}`,
          {
            headers: {
              ...(role === 'NONE'
                ? {}
                : {
                    Cookie:
                      'lumora_admin=' +
                      (role === 'OWNER' ? f.ownerToken : f.adminToken),
                  }),
              ...headers,
            },
            signal: AbortSignal.timeout(15000),
          },
        );
        return { status: r.status, body: await r.json(), headers: r.headers };
      },
      manual(quantity = 2, start = '2091-11-05', end = '2091-11-06') {
        return {
          booking: {
            ...f.input(quantity),
            rental_start: start,
            rental_end: end,
            event: { date: start },
          },
          reason: 'Synthetic WhatsApp agreement',
        };
      },
      command(version = 1) {
        return {
          version,
          reason: 'Synthetic documented operator request',
          policy_reference:
            'Synthetic fixture terms; no fee or automatic refund',
        };
      },
      async postAdmin(
        path: string,
        body: unknown,
        role: 'OWNER' | 'ADMIN' | 'NONE' = 'ADMIN',
        key: string = randomUUID(),
        headers: Record<string, string> = {},
      ) {
        const session = role === 'OWNER' ? f.owner : f.admin;
        const r = await fetch(
          `http://127.0.0.1:${addr.port}/api/admin${path}`,
          {
            method: 'POST',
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
                    'X-CSRF-Token': session.csrf_token,
                  }),
              ...headers,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
          },
        );
        return { status: r.status, body: await r.json(), headers: r.headers };
      },
      async close() {
        await runtime!.shutdown();
        await f.close();
      },
    };
  } catch (e) {
    await runtime?.shutdown();
    await f.close();
    throw e;
  }
}
