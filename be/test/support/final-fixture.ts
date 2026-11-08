import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createSnapFixture, fakeMidtrans } from './snap-fixture.js';
import { createNotificationService } from '../../src/modules/payments/notification.service.js';
import { createMidtransSandboxAdapter } from '../../src/modules/payments/midtrans.adapter.js';
import {
  createAuthService,
  digestSession,
} from '../../src/modules/auth/auth.service.js';
import { createBookingService } from '../../src/modules/reservations/booking.service.js';
import { createFinalService } from '../../src/modules/payments/final.service.js';
import { createFinalRouter } from '../../src/modules/payments/final.controller.js';
import type {
  FinalActor,
  FinalScheduleFixture,
} from '../../src/modules/payments/final.repository.js';
import { startServer } from '../../src/lifecycle.js';
import { loadConfig } from '../../src/config/environment.js';

export async function createFinalFixture() {
  const session = {
    token: '11111111-1111-4111-8111-111111111111',
    redirect_url:
      'https://app.sandbox.midtrans.com/snap/v4/redirection/22222222-2222-4222-8222-222222222222',
  };
  let finalCalls = 0,
    mode = 'success',
    hook: (() => Promise<void>) | undefined;
  const transport: typeof fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as {
        transaction_details: { order_id: string };
      };
      if (body.transaction_details.order_id.startsWith('LMR-FINAL-')) {
        finalCalls++;
        await hook?.();
        if (mode === 'timeout') throw new Error('synthetic private error');
        if (mode === 'reject') return Response.json({}, { status: 401 });
        if (mode === 'malformed')
          return Response.json({ token: 'unsafe' }, { status: 201 });
      }
      return Response.json(session, { status: 201 });
    }
    return Response.json({ status_code: '404' }, { status: 404 });
  };
  const f = await createSnapFixture(transport);
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const checkout = await f.service.checkout(f.input(2), randomUUID());
    assert.equal(checkout.receipt.payment.integration_status, 'READY');
    if (checkout.receipt.payment.integration_status !== 'READY')
      throw new Error('Expected fixture');
    const initial = checkout.receipt.payment,
      bookingId = checkout.receipt.reservation_id;
    const notifications = createNotificationService(
      f.db.pool,
      fakeMidtrans,
      createMidtransSandboxAdapter(fakeMidtrans, transport),
      f.allocator,
    );
    await notifications.applyStatus(initial.order_id, {
      order_id: initial.order_id,
      merchant_id: fakeMidtrans.merchantId,
      transaction_id: randomUUID(),
      gross_amount: '10000.00',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'bank_transfer',
      settlement_time: '2026-11-08 09:00:00',
    });
    const config = {
      publicOrigin: 'https://final.example.test',
      secureCookie: true,
      sessionSecret: 'final-test-only-secret-longer-than-32-bytes',
    };
    const auth = await createAuthService(f.db.pool, config),
      booking = await createBookingService(f.db.pool, config);
    const adminToken = randomBytes(32).toString('hex'),
      adminCsrf = randomBytes(32).toString('hex');
    const user = (await f.db.pool.query('SELECT id FROM lumora.users LIMIT 1'))
      .rows[0].id as string;
    await f.db.pool.query(
      "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",
      [digestSession(adminToken), user, adminCsrf],
    );
    const admin: FinalActor = {
      kind: 'ADMIN',
      session: await auth.authenticate(adminToken),
    };
    const record = (
      await f.db.pool.query(
        'SELECT code FROM lumora.reservations WHERE id=$1',
        [bookingId],
      )
    ).rows[0];
    const lookup = await booking.lookup(
      { booking_code: record.code, whatsapp: f.input().customer.whatsapp },
      'synthetic-final-source',
      null,
    );
    const customer: FinalActor = {
      kind: 'CUSTOMER',
      session: await booking.authenticate(lookup.token),
    };
    const schedule: FinalScheduleFixture = {
      purpose: 'SYNTHETIC',
      deadline: new Date(Date.now() + 2 * 3600000).toISOString(),
      attempt_minutes: 30,
    };
    const adapter = createMidtransSandboxAdapter(fakeMidtrans, transport);
    const final = await createFinalService(
      f.db.pool,
      fakeMidtrans,
      adapter,
      schedule,
    );
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      async () => {},
      f.db.checkReady,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      createFinalRouter(final, auth, booking, config),
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    return {
      ...f,
      final,
      adapter,
      schedule,
      config,
      auth,
      booking,
      bookingId,
      initial,
      user,
      admin,
      customer,
      adminToken,
      customerToken: lookup.token,
      mode: (value: string) => {
        mode = value;
      },
      hook: (value: typeof hook) => {
        hook = value;
      },
      calls: () => finalCalls,
      async post(
        actor: 'ADMIN' | 'CUSTOMER' | 'NONE' = 'CUSTOMER',
        body: unknown = {},
        key: string = randomUUID(),
        id = bookingId,
        extra: Record<string, string> = {},
      ) {
        const who = actor === 'ADMIN' ? admin : customer;
        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/payments/${id}/final`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: config.publicOrigin,
              'Idempotency-Key': key,
              ...(actor === 'NONE'
                ? {}
                : {
                    Cookie:
                      actor === 'ADMIN'
                        ? `lumora_admin=${adminToken}`
                        : `lumora_booking=${lookup.token}`,
                    'X-CSRF-Token': who.session.csrf_token,
                  }),
              ...extra,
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
      async payment() {
        return (
          await f.db.pool.query(
            "SELECT * FROM lumora.payments WHERE kind='FINAL' AND source='MIDTRANS' ORDER BY created_at DESC,id LIMIT 1",
          )
        ).rows[0];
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
