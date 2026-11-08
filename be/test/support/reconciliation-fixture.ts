import { createHash, randomUUID } from 'node:crypto';
import { createSnapFixture, fakeMidtrans, product } from './snap-fixture.js';
import { createReconciliationService } from '../../src/modules/payments/reconciliation.service.js';
import { createReconciliationRepository } from '../../src/modules/payments/reconciliation.repository.js';
import { createMidtransSandboxAdapter } from '../../src/modules/payments/midtrans.adapter.js';

const session = {
  token: '11111111-1111-4111-8111-111111111111',
  redirect_url:
    'https://app.sandbox.midtrans.com/snap/v4/redirection/22222222-2222-4222-8222-222222222222',
};
export async function createReconciliationFixture() {
  let mode = '404',
    snapCalls = 0,
    coreCancels = 0,
    gets = 0;
  let hook: ((url: string, init?: RequestInit) => Promise<void>) | undefined;
  let override: Record<string, unknown> = {};
  const transport: typeof fetch = async (input, init) => {
    const url = String(input);
    await hook?.(url, init);
    if (url.endsWith('/snap/v1/transactions'))
      return Response.json(session, { status: 201 });
    if (url.includes('/snap/v1/transactions/')) {
      snapCalls++;
      return mode === 'cancel-unavailable'
        ? Response.json({}, { status: 401 })
        : Response.json(
            snapCalls > 1
              ? { error_messages: ['token already canceled'] }
              : { canceled_at: new Date().toISOString() },
            { status: snapCalls > 1 ? 400 : 200 },
          );
    }
    if (url.endsWith('/cancel')) {
      coreCancels++;
      mode = 'cancel';
      return Response.json({ status_code: '200' });
    }
    gets++;
    if (mode === 'unavailable') throw new Error('synthetic network outage');
    if (mode === '404' || mode === 'cancel-unavailable')
      return Response.json({ status_code: '404' }, { status: 404 });
    const order = decodeURIComponent(url.split('/').at(-2)!);
    const p = (
      await f.db.pool.query(
        'SELECT * FROM lumora.payments WHERE provider_order_id=$1',
        [order],
      )
    ).rows[0];
    return Response.json({
      order_id: order,
      merchant_id: fakeMidtrans.merchantId,
      transaction_id:
        p.provider_transaction_id ?? '90000000-0000-4000-8000-000000000001',
      gross_amount: p.amount + '.00',
      status_code: mode === 'pending' ? '201' : '200',
      transaction_status: mode,
      payment_type: 'bank_transfer',
      settlement_time: '2026-11-08 09:00:00',
      ...override,
    });
  };
  const f = await createSnapFixture(transport);
  const adapter = createMidtransSandboxAdapter(fakeMidtrans, transport);
  const repository = createReconciliationRepository(f.db.pool, f.allocator);
  const worker = await createReconciliationService(
    f.db.pool,
    fakeMidtrans,
    adapter,
    f.allocator,
  );
  return {
    ...f,
    adapter,
    repository,
    worker,
    mode: (value: string) => {
      mode = value;
    },
    override: (value: Record<string, unknown>) => {
      override = value;
    },
    hook: (value: typeof hook) => {
      hook = value;
    },
    calls: () => ({ snap: snapCalls, cancel: coreCancels, get: gets }),
    async expired(state = 'READY', quantity = 2) {
      const original = await f.service.checkout(
        f.input(quantity),
        randomUUID(),
      );
      const booking = randomUUID(),
        payment = randomUUID(),
        order = 'LMR-DP-' + randomUUID(),
        digest = createHash('sha256').update(randomUUID()).digest('hex');
      await f.allocator.withProduct(product, async ({ client }) => {
        await client.query(
          'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
          [original.receipt.reservation_id],
        );
        await client.query(
          "UPDATE lumora.reservations SET status='CANCELLED' WHERE id=$1",
          [original.receipt.reservation_id],
        );
        await client.query(
          "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
          [original.receipt.reservation_id],
        );
        await client.query(
          `WITH instant AS(SELECT clock_timestamp()-interval '31 minutes' t)
         INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,rental_start,rental_end,quantity,status,created_at,hold_expires_at,event_date,fulfillment,configuration_version,pricing_snapshot,policy_snapshot)
         SELECT $1::uuid,$1::text,r.product_id,r.customer_id,r.customer_name_snapshot,r.customer_whatsapp_snapshot,r.rental_start,r.rental_end,r.quantity,'AWAITING_PAYMENT',t,t+interval '30 minutes',r.event_date,r.fulfillment,r.configuration_version,r.pricing_snapshot,r.policy_snapshot
         FROM lumora.reservations r CROSS JOIN instant WHERE r.id=$2`,
          [booking, original.receipt.reservation_id],
        );
        for (let index = 0; index < quantity; index++)
          await client.query(
            "INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) SELECT $1,product_id,$2,unit_id,'HELD' FROM lumora.reservation_units WHERE reservation_id=$3 ORDER BY unit_id LIMIT 1 OFFSET $4",
            [randomUUID(), booking, original.receipt.reservation_id, index],
          );
        await client.query(
          `INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id,created_at,expires_at)
         SELECT $1,id,'MIDTRANS','DP',(pricing_snapshot->>'initial_payment')::bigint,'INITIAL_RENTAL_PAYMENT',$3,$3,$4,$5,created_at,hold_expires_at FROM lumora.reservations WHERE id=$2`,
          [payment, booking, digest, order, fakeMidtrans.merchantId],
        );
        await client.query(
          "INSERT INTO lumora.payment_initiations(payment_id,enabled_payments) VALUES($1,ARRAY['bca_va'])",
          [payment],
        );
        if (state !== 'NEW') {
          await client.query(
            "UPDATE lumora.payment_initiations SET state='SENDING',dispatch_id=$2,sent_at=clock_timestamp(),next_check_at=clock_timestamp()-interval '1 second' WHERE payment_id=$1",
            [payment, randomUUID()],
          );
          if (state === 'READY')
            await client.query(
              "UPDATE lumora.payment_initiations SET state='READY',snap_token=$2,redirect_url=$3,next_check_at=NULL WHERE payment_id=$1",
              [payment, session.token, session.redirect_url],
            );
          if (state === 'UNKNOWN')
            await client.query(
              "UPDATE lumora.payment_initiations SET state='UNKNOWN' WHERE payment_id=$1",
              [payment],
            );
        }
      });
      return { booking, payment, order };
    },
    async task(booking: string) {
      return (
        await f.db.pool.query(
          'SELECT * FROM lumora.payment_reconciliation_tasks WHERE reservation_id=$1',
          [booking],
        )
      ).rows[0];
    },
    async due(booking: string) {
      await f.db.pool.query(
        "UPDATE lumora.payment_reconciliation_tasks SET next_run_at=clock_timestamp()-interval '1 second' WHERE reservation_id=$1 AND state='WAITING'",
        [booking],
      );
    },
  };
}
