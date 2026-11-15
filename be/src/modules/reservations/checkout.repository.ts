import { randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import type { quote } from '../catalog/business-quote.js';
import type { packageQuote } from '../catalog/rental-package.service.js';
import type { CheckoutInput } from './checkout.validation.js';
type Snapshot = ReturnType<typeof quote> | ReturnType<typeof packageQuote>;
interface Agreement {
  id: string;
  code: string;
  created_at: string;
  hold_expires_at: string;
  pricing_snapshot: Snapshot;
}
function receipt(row: Agreement) {
  const snapshot = row.pricing_snapshot;
  const iso = (value: string) =>
    value.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');
  return {
    reservation_id: row.id,
    booking_code: row.code,
    is_creation_receipt: true,
    creation_status: 'AWAITING_PAYMENT',
    created_at: iso(row.created_at),
    hold_expires_at: iso(row.hold_expires_at),
    rental_start: snapshot.rental_start,
    rental_end: snapshot.rental_end,
    quantity: snapshot.quantity,
    ...(snapshot.schema_version === 2 &&
      'package' in snapshot && { package: snapshot.package }),
    price: {
      currency: 'IDR',
      rental_subtotal: snapshot.rental_subtotal,
      delivery_fee: snapshot.delivery_fee,
      rental_total: snapshot.rental_total,
      deposit_expected: snapshot.deposit_expected,
      dp_due: snapshot.dp_due,
      initial_payment: snapshot.initial_payment,
      remaining_after_initial_payment: snapshot.remaining_after_initial_payment,
    },
    payment: {
      integration_status: 'NOT_INTEGRATED' as const,
      snap_token: null,
      redirect_url: null,
    },
  };
}
export type CheckoutReceipt = ReturnType<typeof receipt>;
export function createCheckoutRepository(pool: Pool) {
  return {
    async checkSchema() {
      const result = await pool.query(
        "SELECT to_regclass('lumora.customers') IS NOT NULL AND to_regclass('lumora.reservations') IS NOT NULL AND to_regclass('lumora.reservation_units') IS NOT NULL AND to_regclass('lumora.checkout_idempotency_keys') IS NOT NULL AND to_regprocedure('lumora.valid_checkout_pricing(jsonb)') IS NOT NULL AS ready",
      );
      if (!result.rows[0]?.ready)
        throw new Error('Checkout schema migration is required');
    },
    async product() {
      const row = (
        await pool.query<{ id: string }>(
          "SELECT id FROM lumora.products WHERE slug='standing-rotary-premium'",
        )
      ).rows[0];
      if (!row) throw new AuthError(404, 'NOT_FOUND');
      return row.id;
    },
  };
}
export function checkoutQueries(client: PoolClient) {
  return {
    async replay(key: string, request: string) {
      const existing = (
        await client.query<{ request_digest: string; reservation_id: string }>(
          "SELECT request_digest,reservation_id FROM lumora.checkout_idempotency_keys WHERE command_scope='guest_checkout_v1' AND key_digest=$1 FOR UPDATE",
          [key],
        )
      ).rows[0];
      if (!existing) return null;
      if (existing.request_digest !== request)
        throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
      const row = (
        await client.query<Agreement>(
          'SELECT id,code,created_at,hold_expires_at,pricing_snapshot FROM lumora.reservations WHERE id=$1',
          [existing.reservation_id],
        )
      ).rows[0];
      if (!row) throw new Error('Missing checkout result');
      return receipt(row);
    },
    async create(
      product: string,
      input: CheckoutInput,
      snapshot: Snapshot,
      terms: unknown,
      key: string,
      request: string,
      commandScope = 'guest_checkout_v1',
    ) {
      const id = randomUUID();
      await client.query(
        'INSERT INTO lumora.checkout_idempotency_keys(command_scope,key_digest,request_digest,reservation_id) VALUES($1,$2,$3,$4)',
        [commandScope, key, request, id],
      );
      // A public guest cannot edit an existing customer profile just by knowing
      // its phone. Agreement-specific contact fields remain immutable snapshots.
      await client.query(
        'INSERT INTO lumora.customers(id,full_name,whatsapp_normalized,email) VALUES($1,$2,$3,$4) ON CONFLICT(whatsapp_normalized) DO NOTHING',
        [
          randomUUID(),
          input.customer.full_name,
          input.customer.whatsapp,
          input.customer.email,
        ],
      );
      const customer = (
        await client.query<{ id: string }>(
          'SELECT id FROM lumora.customers WHERE whatsapp_normalized=$1 FOR UPDATE',
          [input.customer.whatsapp],
        )
      ).rows[0];
      if (!customer) throw new Error('Customer changed during checkout');
      const delivery =
        input.fulfillment.type === 'DELIVERY' ? input.fulfillment : null;
      const row = (
        await client.query<Agreement>(
          `WITH instant AS (SELECT clock_timestamp() AS stamp)
        INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,customer_email_snapshot,
          rental_start,rental_end,quantity,status,created_at,updated_at,hold_expires_at,event_date,fulfillment,delivery_address,preferred_time,notes,configuration_version,pricing_snapshot,policy_snapshot,package_id,package_revision_id)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'AWAITING_PAYMENT',stamp,stamp,stamp+interval '30 minutes',$11,$12,$13,$14,$15,$16,$17,$18,$19,$20 FROM instant
        RETURNING id,code,created_at,hold_expires_at,pricing_snapshot`,
          [
            id,
            'LMR-' + randomBytes(16).toString('hex').toUpperCase(),
            product,
            customer.id,
            input.customer.full_name,
            input.customer.whatsapp,
            input.customer.email,
            input.rental_start,
            input.rental_end,
            input.quantity,
            input.event.date,
            input.fulfillment.type,
            delivery?.address ?? null,
            delivery?.preferred_time ?? null,
            input.event.notes,
            snapshot.configuration_version,
            JSON.stringify(snapshot),
            JSON.stringify({
              schema_version: 1,
              configuration_version: snapshot.configuration_version,
              terms_version: snapshot.terms_version,
              terms,
            }),
            'package' in snapshot ? snapshot.package.id : null,
            'package' in snapshot ? snapshot.package.revision_id : null,
          ],
        )
      ).rows[0];
      if (!row) throw new Error('Missing reservation result');
      return { id, receipt: receipt(row) };
    },
    async audit(id: string) {
      await client.query(
        "INSERT INTO lumora.activity_logs(id,action,object_type,object_id) VALUES($1,'GUEST_CHECKOUT_HELD','RESERVATION',$2)",
        [randomUUID(), id],
      );
    },
  };
}
