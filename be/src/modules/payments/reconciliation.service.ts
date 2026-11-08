import type { Pool } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import { createAllocationService } from '../inventory/allocation.service.js';
import type { MidtransSandboxConfig } from './midtrans.config.js';
import type { MidtransSandboxAdapter } from './midtrans.adapter.js';
import { SnapFailure } from './midtrans.adapter.js';
import { createNotificationService } from './notification.service.js';
import {
  createReconciliationRepository,
  type ReconciliationJob,
  type ReconciliationReason,
  type ReleaseProof,
} from './reconciliation.repository.js';

export async function createReconciliationService(
  pool: Pool,
  config: MidtransSandboxConfig,
  adapter: MidtransSandboxAdapter,
  allocator = createAllocationService(pool),
) {
  const repository = createReconciliationRepository(pool, allocator);
  await repository.checkSchema();
  const notifications = createNotificationService(
    pool,
    config,
    adapter,
    allocator,
    'RECONCILIATION',
  );
  async function processJob(job: ReconciliationJob, signal?: AbortSignal) {
    const complete = (
      state: 'WAITING' | 'DONE' | 'REVIEW',
      reason: ReconciliationReason,
    ) => repository.complete(job, state, reason);
    try {
      const snapshot = await repository.snapshot(job);
      if (!snapshot) return;
      if (snapshot.payments.some((p) => p.status === 'PAID_NEEDS_REVIEW')) {
        await complete('REVIEW', 'VERIFIED_FUNDS');
        return;
      }
      if (
        !['AWAITING_PAYMENT', 'CANCELLED', 'EXPIRED'].includes(
          snapshot.reservation.status,
        )
      ) {
        await complete('DONE', 'CONFIRMED');
        return;
      }
      if (snapshot.payments.some((p) => p.verified_at !== null)) {
        await complete('REVIEW', 'VERIFIED_FUNDS');
        return;
      }
      if (snapshot.payments.length > 3) {
        await complete('REVIEW', 'MISMATCH');
        return;
      }
      const proofs: ReleaseProof[] = [];
      for (const payment of snapshot.payments) {
        signal?.throwIfAborted();
        if (
          payment.source !== 'MIDTRANS' ||
          !payment.provider_order_id ||
          payment.merchant_id !== config.merchantId ||
          adapter.merchantId !== config.merchantId
        ) {
          await complete('REVIEW', 'MISMATCH');
          return;
        }
        // Durable never-sent attempts have no external capability to revoke.
        if (
          payment.state === 'NEW' &&
          payment.dispatch_id === null &&
          payment.snap_token === null
        ) {
          proofs.push({ payment, stopped: true });
          continue;
        }
        const order = payment.provider_order_id;
        const inspect = async () => {
          signal?.throwIfAborted();
          const result = await adapter.lookup(order, signal);
          const status =
            result.kind === 'FOUND'
              ? await notifications.applyStatus(order, result.value)
              : null;
          const fresh = await repository.snapshot(job);
          if (!fresh) return { stop: true, status };
          if (fresh.payments.some((p) => p.status === 'PAID_NEEDS_REVIEW')) {
            await complete('REVIEW', 'VERIFIED_FUNDS');
            return { stop: true, status };
          }
          if (fresh.reservation.status === 'CONFIRMED') {
            await complete('DONE', 'CONFIRMED');
            return { stop: true, status };
          }
          if (fresh.payments.some((p) => p.verified_at !== null)) {
            await complete('REVIEW', 'VERIFIED_FUNDS');
            return { stop: true, status };
          }
          return { stop: false, status };
        };
        let observed = await inspect();
        if (observed.stop) return;
        if (
          !snapshot.reservation.expired &&
          snapshot.reservation.status === 'AWAITING_PAYMENT'
        ) {
          await complete('WAITING', 'PENDING');
          return;
        }
        if (observed.status?.state === 'pending') {
          // Never use Core cancel on captured/authorized cards. The configured VA
          // methods cannot cancel settled money; a race is rechecked via Status.
          if (!['bank_transfer', 'echannel'].includes(observed.status.method)) {
            await complete('REVIEW', 'UNSUPPORTED_METHOD');
            return;
          }
          await adapter.cancelPending(order, signal);
          observed = await inspect();
          if (observed.stop) return;
        }
        const terminal = (state: string | undefined) =>
          state !== undefined &&
          ['expire', 'cancel', 'deny', 'failure'].includes(state);
        if (observed.status && !terminal(observed.status.state)) {
          await complete('REVIEW', 'UNSUPPORTED_METHOD');
          return;
        }
        if (!payment.snap_token) {
          await complete('WAITING', 'UNKNOWN_SESSION');
          return;
        }
        const absent =
          observed.status === null && payment.provider_transaction_id === null;
        await adapter.cancelSnap(payment.snap_token, signal);
        const final = await inspect();
        if (final.stop) return;
        if (!(final.status ? terminal(final.status.state) : absent)) {
          await complete('WAITING', 'PROVIDER_UNAVAILABLE');
          return;
        }
        proofs.push({ payment, stopped: true });
      }
      await repository.release(job, proofs);
    } catch (error) {
      const mismatch =
        error instanceof AuthError && [400, 422].includes(error.status);
      const provider =
        error instanceof SnapFailure ||
        (error instanceof AuthError && error.status === 503);
      await complete(
        mismatch ? 'REVIEW' : 'WAITING',
        mismatch
          ? 'MISMATCH'
          : provider
            ? 'PROVIDER_UNAVAILABLE'
            : 'LOCAL_FAILURE',
      );
    }
  }
  return {
    processJob,
    async runBatch(limit = 10, signal?: AbortSignal) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 10)
        throw new Error('Invalid reconciliation batch size');
      await repository.discover();
      let processed = 0;
      while (processed < limit && !signal?.aborted) {
        const job = await repository.claim();
        if (!job) break;
        try {
          await processJob(job, signal);
        } catch {
          // If even persisting failure fails, the durable lease recovers later.
          throw new Error('Reconciliation task persistence failed');
        }
        processed++;
      }
      return processed;
    },
  };
}
