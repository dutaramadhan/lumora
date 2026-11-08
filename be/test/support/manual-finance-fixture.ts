import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createSnapFixture, fakeMidtrans } from './snap-fixture.js';
import { createCheckoutService } from '../../src/modules/reservations/checkout.service.js';
import { createNotificationService } from '../../src/modules/payments/notification.service.js';
import { createMidtransSandboxAdapter } from '../../src/modules/payments/midtrans.adapter.js';
import {
  createAuthService,
  digestSession,
} from '../../src/modules/auth/auth.service.js';
import { createAdminRouter } from '../../src/modules/auth/auth.controller.js';
import { createManualFinanceService } from '../../src/modules/payments/manual.service.js';
import { createManualFinanceRouter } from '../../src/modules/payments/manual.controller.js';
import { createLedgerRouter } from '../../src/modules/payments/ledger.controller.js';
import { createMediaService } from '../../src/modules/media/media.service.js';
import { startServer } from '../../src/lifecycle.js';
import { loadConfig } from '../../src/config/environment.js';
import sharp from 'sharp';

export async function createManualFinanceFixture(
  gateway = false,
  midtrans = fakeMidtrans,
) {
  const snap = {
    token: '11111111-1111-4111-8111-111111111111',
    redirect_url:
      'https://app.sandbox.midtrans.com/snap/v4/redirection/22222222-2222-4222-8222-222222222222',
  };
  let gets = 0,
    mode = 'confirmed',
    hook: (() => Promise<void>) | undefined;
  let patch: Record<string, unknown> = {};
  const transport: typeof fetch = async (url, init) => {
    if (init?.method === 'POST') return Response.json(snap, { status: 201 });
    gets++;
    await hook?.();
    if (mode === 'unavailable') return Response.json({}, { status: 503 });
    const order = decodeURIComponent(String(url).split('/').at(-2)!);
    const p = (
      await f.db.pool.query(
        'SELECT * FROM lumora.payments WHERE provider_order_id=$1',
        [order],
      )
    ).rows[0];
    const r = (
      await f.db.pool.query(
        "SELECT * FROM lumora.payment_refunds WHERE payment_id=$1 AND source='MIDTRANS' ORDER BY created_at,id LIMIT 1",
        [p.id],
      )
    ).rows[0];
    const entry = {
      refund_chargeback_id: r?.provider_refund_id?.split(':').at(-1),
      refund_key: r?.reference,
      refund_amount: r?.amount + '.00',
      refund_method: 'online',
      ...(mode === 'unconfirmed'
        ? {}
        : { bank_confirmed_at: '2026-11-08 09:05:00' }),
    };
    return Response.json({
      order_id: order,
      transaction_id: p.provider_transaction_id,
      merchant_id: midtrans.merchantId,
      gross_amount: p.amount + '.00',
      currency: 'IDR',
      status_code: '200',
      transaction_status: 'partial_refund',
      payment_type: p.method,
      fraud_status: 'accept',
      refunds: [entry],
      ...patch,
    });
  };
  const f = await createSnapFixture(transport, midtrans);
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const checkout = gateway
      ? f.service
      : await createCheckoutService(f.db.pool, f.allocator);
    const result = await checkout.checkout(f.input(2), randomUUID()),
      bookingId = result.receipt.reservation_id;
    const adapter = createMidtransSandboxAdapter(midtrans, transport);
    let gatewayPayment: string | undefined;
    if (gateway) {
      assert.equal(result.receipt.payment.integration_status, 'READY');
      if (result.receipt.payment.integration_status !== 'READY')
        throw new Error('Expected fixture');
      const p = result.receipt.payment;
      gatewayPayment = p.payment_id;
      await createNotificationService(
        f.db.pool,
        midtrans,
        adapter,
        f.allocator,
      ).applyStatus(p.order_id, {
        order_id: p.order_id,
        merchant_id: midtrans.merchantId,
        transaction_id: randomUUID(),
        gross_amount: '10000.00',
        status_code: '200',
        transaction_status: 'settlement',
        payment_type: 'credit_card',
        fraud_status: 'accept',
        settlement_time: '2026-11-08 09:00:00',
      });
    }
    const config = {
      publicOrigin: 'https://finance.example.test',
      secureCookie: true,
      sessionSecret: 'finance-synthetic-secret-longer-than-32-bytes',
    };
    const auth = await createAuthService(f.db.pool, config),
      ownerToken = randomBytes(32).toString('hex'),
      adminToken = randomBytes(32).toString('hex');
    const user = (await f.db.pool.query('SELECT id FROM lumora.users LIMIT 1'))
        .rows[0].id as string,
      adminId = randomUUID();
    await f.db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'finance-admin@example.test','not-a-login-credential','ADMIN')",
      [adminId],
    );
    for (const [token, id] of [
      [ownerToken, user],
      [adminToken, adminId],
    ])
      await f.db.pool.query(
        "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",
        [digestSession(token!), id, randomBytes(32).toString('hex')],
      );
    const owner = await auth.authenticate(ownerToken),
      admin = await auth.authenticate(adminToken);
    const finance = await createManualFinanceService(
        f.db.pool,
        midtrans,
        adapter,
        f.allocator,
      ),
      adminRouter = createAdminRouter(auth, config);
    adminRouter.use(createManualFinanceRouter(finance));
    adminRouter.use(createLedgerRouter(f.db.pool));
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      async () => {},
      f.db.checkReady,
      adminRouter,
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const receipt = (amount = '10000') => ({
      kind: 'DP',
      amount,
      method: 'BANK_TRANSFER',
      received_at: new Date(Date.now() - 1000).toISOString(),
      reference: 'manual-' + randomUUID(),
      reason: 'Synthetic actual receipt',
      confirmed_received: true,
    });
    const request = (source = 'MANUAL', amount = '1000') => ({
      source,
      amount,
      reason: 'Explicit synthetic refund',
      approved: true,
      reference:
        source === 'MANUAL'
          ? 'request-' + randomUUID()
          : 'synthetic_refund_key',
      ...(source === 'MANUAL'
        ? { method: 'BANK_TRANSFER' }
        : { provider_refund_id: '12345' }),
    });
    const proof = () => ({
      refunded_at: new Date(Date.now() - 1000).toISOString(),
      reference: 'bank-return-' + randomUUID(),
      confirmed_refunded: true,
    });
    return {
      ...f,
      finance,
      adapter,
      owner,
      admin,
      user,
      adminId,
      bookingId,
      gatewayPayment,
      receipt,
      request,
      proof,
      ownerToken,
      adminToken,
      mode: (v: string) => {
        mode = v;
      },
      patch: (v: Record<string, unknown>) => {
        patch = v;
      },
      hook: (v: typeof hook) => {
        hook = v;
      },
      gets: () => gets,
      async get(path: string, role: 'OWNER' | 'ADMIN' | 'NONE' = 'OWNER') {
        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/admin${path}`,
          {
            headers:
              role === 'NONE'
                ? {}
                : {
                    Cookie:
                      'lumora_admin=' +
                      (role === 'OWNER' ? ownerToken : adminToken),
                  },
            signal: AbortSignal.timeout(15000),
          },
        );
        return {
          status: response.status,
          body: await response.json(),
          headers: response.headers,
        };
      },
      async post(
        path: string,
        body: unknown = {},
        role: 'OWNER' | 'ADMIN' | 'NONE' = 'OWNER',
        key: string = randomUUID(),
        extra: Record<string, string> = {},
      ) {
        const session = role === 'OWNER' ? owner : admin;
        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/admin${path}`,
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
                      (role === 'OWNER' ? ownerToken : adminToken),
                    'X-CSRF-Token': session.csrf_token,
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
      async image(kind: 'EVIDENCE' | 'PRODUCT' = 'EVIDENCE') {
        const media = await createMediaService(f.db.pool);
        const buffer = await sharp({
          create: { width: 2, height: 2, channels: 3, background: '#ffffff' },
        })
          .png()
          .toBuffer();
        return media.upload(owner, kind, buffer, 'image/png');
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
