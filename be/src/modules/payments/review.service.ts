import type { Pool } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import { uuid } from '../catalog/business-config.validation.js';
import type { createAllocationService } from '../inventory/allocation.service.js';
import { commandKey } from './manual.validation.js';
import type { MidtransSandboxAdapter } from './midtrans.adapter.js';
import type { MidtransSandboxConfig } from './midtrans.config.js';
import { decodeProviderStatus } from './notification.validation.js';
import { createReviewRepository } from './review.repository.js';
import { resolutionInput } from './review.validation.js';

// Tests may inject the existing synthetic allocator. Bootstrap supplies none;
// shared scheduling approval gates remain authoritative for every rebooking.
export async function createReviewService(
  pool: Pool,
  config?: MidtransSandboxConfig,
  adapter?: Pick<MidtransSandboxAdapter, 'status' | 'merchantId'>,
  allocator?: ReturnType<typeof createAllocationService>,
) {
  const repository = createReviewRepository(pool, allocator);
  await repository.checkSchema();
  return {
    list(session: AdminSession, after: unknown) {
      return repository.list(
        session,
        after === undefined ? null : uuid(after).toLowerCase(),
      );
    },
    detail(session: AdminSession, id: unknown) {
      return repository.detail(session, uuid(id).toLowerCase());
    },
    async resolve(
      session: AdminSession,
      id: unknown,
      body: unknown,
      key: unknown,
    ) {
      const reservation = uuid(id).toLowerCase(),
        input = resolutionInput(body),
        command = commandKey(key);
      const prepared = await repository.prepare(
        session,
        reservation,
        input,
        command,
      );
      if (input.action === 'REBOOK' && !prepared.replayed) {
        for (const p of prepared.snapshot.payments.filter(
          (p) => p.verified_at && p.source === 'MIDTRANS',
        )) {
          if (!config || !adapter || adapter.merchantId !== config.merchantId)
            throw new AuthError(503, 'PAYMENT_VERIFICATION_UNAVAILABLE');
          if (p.merchant_id !== config.merchantId || !p.provider_order_id)
            throw new AuthError(422, 'PAYMENT_VERIFICATION_MISMATCH');
          try {
            // Fixed-host bounded GET only, after committing all database locks.
            const status = decodeProviderStatus(
              await adapter.status(p.provider_order_id),
            );
            if (
              status.order !== p.provider_order_id ||
              status.merchant !== p.merchant_id ||
              status.transaction !== p.provider_transaction_id ||
              status.amount !== p.amount ||
              status.method !== p.method
            )
              throw new AuthError(422, 'PAYMENT_VERIFICATION_MISMATCH');
            if (
              status.code !== '200' ||
              !['settlement', 'capture'].includes(status.state) ||
              (status.state === 'capture' && status.method !== 'credit_card') ||
              (status.fraud !== null && status.fraud !== 'accept') ||
              (status.method === 'credit_card' && status.fraud !== 'accept')
            )
              throw new AuthError(409, 'PAYMENT_REVIEW_UNRESOLVED');
          } catch (error) {
            if (error instanceof AuthError && [409, 422].includes(error.status))
              throw error;
            throw new AuthError(503, 'PAYMENT_VERIFICATION_UNAVAILABLE');
          }
        }
      }
      // Fresh actor/session, complete state token, all money and shared allocator
      // are rechecked together after I/O. Cached snapshots never grant a mutation.
      return repository.resolve(session, reservation, input, command);
    },
  };
}
