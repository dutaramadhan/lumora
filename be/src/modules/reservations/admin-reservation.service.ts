import type { Pool } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import { createAllocationService } from '../inventory/allocation.service.js';
import { createBusinessConfigRepository } from '../catalog/business-config.repository.js';
import { missingPolicy } from '../catalog/business-config.validation.js';
import { quote } from '../catalog/business-quote.js';
import { createRentalPackageRepository } from '../catalog/rental-package.repository.js';
import { packageQuote } from '../catalog/rental-package.service.js';
import { rentalPeriod } from '../../shared/rental-period.js';
import { checkoutQueries } from './checkout.repository.js';
import {
  createAdminReservationRepository,
  adminReservationQueries,
} from './admin-reservation.repository.js';
import {
  manualReservationInput,
  reservationCommandInput,
  commandKey,
  fingerprint,
  reservationId,
  type ReservationAction,
} from './admin-reservation.validation.js';

export interface RescheduleFixture {
  purpose: 'SYNTHETIC';
  same_duration_no_price_change: true;
}
export async function createAdminReservationService(
  pool: Pool,
  allocator = createAllocationService(pool),
  rescheduleFixture?: RescheduleFixture,
) {
  const repository = createAdminReservationRepository(pool),
    settings = createBusinessConfigRepository(pool),
    packages = createRentalPackageRepository(pool);
  const amendment = rescheduleFixture && { ...rescheduleFixture };
  await repository.checkSchema();
  return {
    async create(session: AdminSession, value: unknown, key: unknown) {
      const input = manualReservationInput(value),
        keyHash = commandKey(key),
        requestHash = fingerprint(JSON.stringify({ action: 'create', input }));
      const product = await repository.product();
      return allocator.withProduct(product, async (tx) => {
        await repository.authorize(tx.client, session);
        const q = adminReservationQueries(tx.client);
        const replay = await q.replay(session.user_id, keyHash, requestHash);
        if (replay) return { receipt: replay, replayed: true };
        const policy = await settings.checkoutPolicy(tx.client, product);
        if (
          !policy ||
          policy.purpose !== 'PRODUCTION' ||
          missingPolicy(policy).length
        )
          throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
        if (input.booking.accepted_terms_version !== policy.id)
          throw new AuthError(409, 'TERMS_VERSION_CONFLICT');
        const b = input.booking;
        const quoteInput = {
          rental_start: b.rental_start,
          rental_end: b.rental_end,
          quantity: b.quantity,
          payment_choice: b.payment_choice,
          fulfillment:
            b.fulfillment.type === 'PICKUP'
              ? { method: 'PICKUP' }
              : { method: 'DELIVERY', region: b.fulfillment.region },
        };
        let snapshot:
          ReturnType<typeof quote> | ReturnType<typeof packageQuote>;
        if (b.package) {
          const revision = await packages.checkoutRevision(
            tx.client,
            product,
            b.package.id,
          );
          if (!revision || revision.id !== b.package.revision_id)
            throw new AuthError(409, 'PACKAGE_VERSION_CONFLICT');
          snapshot = packageQuote(policy, b.package.id, revision, quoteInput);
        } else {
          // Explicit legacy API requests may still reference a previously rated policy.
          snapshot = quote(policy, policy.id, quoteInput);
        }
        const created = await checkoutQueries(tx.client).create(
          product,
          b,
          snapshot,
          policy.terms,
          fingerprint(session.user_id + ':' + keyHash),
          requestHash,
          'admin_reservation_v1',
        );
        if (!(await q.lock(created.id)).future)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        await tx.allocate(created.id);
        const receipt = await q.record(
          session,
          created.id,
          'MANUAL_CREATED',
          input.reason,
          b.accepted_terms_version,
          {},
          keyHash,
          requestHash,
        );
        return { receipt, replayed: false };
      });
    },
    async command(
      session: AdminSession,
      id: string,
      action: ReservationAction,
      value: unknown,
      key: unknown,
    ) {
      id = reservationId(id);
      const input = reservationCommandInput(action, value),
        keyHash = commandKey(key),
        requestHash = fingerprint(JSON.stringify({ action, id, input }));
      const product = await repository.product(id);
      return allocator.withProduct(product, async (tx) => {
        await repository.authorize(
          tx.client,
          session,
          action === 'approve-without-payment',
        );
        const q = adminReservationQueries(tx.client),
          replay = await q.replay(session.user_id, keyHash, requestHash);
        if (replay) return replay;
        const r = await q.lock(id),
          before = await q.state(r);
        if (r.version !== input.version)
          throw new AuthError(409, 'RESERVATION_VERSION_CONFLICT');
        if (
          !r.future ||
          !['AWAITING_PAYMENT', 'CONFIRMED', 'PREPARING', 'READY'].includes(
            r.status,
          ) ||
          before.units.length !== r.quantity ||
          before.units.some(
            (u) =>
              u.handed_over_at !== null ||
              u.returned_at !== null ||
              u.inspection_cleared_at !== null ||
              !['HELD', 'RESERVED'].includes(u.allocation_state),
          )
        )
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        if (action === 'cancel') {
          if (!r.policy_snapshot.terms.cancellation?.trim())
            throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
          await tx.cancelFuture(id);
        } else {
          if (r.status === 'AWAITING_PAYMENT' && !r.hold_live)
            throw new AuthError(409, 'PAYMENT_EXPIRED');
          if (await q.financialConflict(id))
            throw new AuthError(409, 'PAYMENT_REVIEW_REQUIRED');
          if (action === 'approve-without-payment') {
            if (r.status !== 'AWAITING_PAYMENT')
              throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
            // Check policy via the shared boundary even when no unit replacement
            // is needed. Owner approval never bypasses physical safety/deadline.
            await tx.available({ start: r.rental_start, end: r.rental_end });
            if (!(await tx.confirmHeld(id)))
              throw new AuthError(409, 'INVENTORY_NOT_AVAILABLE');
          } else {
            if (
              !amendment ||
              amendment.purpose !== 'SYNTHETIC' ||
              amendment.same_duration_no_price_change !== true ||
              process.env.NODE_ENV === 'production'
            )
              throw new AuthError(503, 'RESCHEDULE_POLICY_REQUIRED');
            const p = input.period!,
              old = rentalPeriod(r.rental_start, r.rental_end);
            if (p.days !== old.days)
              throw new AuthError(409, 'RESCHEDULE_POLICY_REQUIRED');
            if (p.start === old.start && p.end === old.end)
              throw new AuthError(400, 'INVALID_REQUEST');
            const future = (
              await tx.client.query(
                "SELECT $1::date >= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date ok",
                [p.start],
              )
            ).rows[0].ok;
            if (!future) throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
            // The original quote/terms/event/delivery/payment records remain
            // immutable. Only the operative rental interval is amended.
            await tx.client.query(
              'UPDATE lumora.reservations SET rental_start=$2,rental_end=$3,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
              [id, p.start, p.end],
            );
            await tx.allocate(id);
          }
        }
        return q.record(
          session,
          id,
          action === 'cancel'
            ? 'CANCELLED'
            : action === 'reschedule'
              ? 'RESCHEDULED'
              : 'UNPAID_APPROVED',
          input.reason,
          input.policy_reference,
          before,
          keyHash,
          requestHash,
        );
      });
    },
  };
}
export type AdminReservationService = Awaited<
  ReturnType<typeof createAdminReservationService>
>;
