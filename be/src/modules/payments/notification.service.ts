import type { Pool } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import type { createAllocationService } from '../inventory/allocation.service.js';
import type { MidtransSandboxConfig } from './midtrans.config.js';
import type { MidtransSandboxAdapter } from './midtrans.adapter.js';
import { createNotificationRepository } from './notification.repository.js';
import {
  decodeProviderStatus,
  verifyNotification,
} from './notification.validation.js';

export function createNotificationService(
  pool: Pool,
  config: MidtransSandboxConfig,
  adapter: Pick<MidtransSandboxAdapter, 'merchantId' | 'status'>,
  allocator?: ReturnType<typeof createAllocationService>,
  source: 'WEBHOOK' | 'RECONCILIATION' = 'WEBHOOK',
) {
  const repository = createNotificationRepository(pool, allocator, source);
  return {
    // Trusted internal caller supplies a just-fetched Status API response. There
    // is no HTTP route accepting this method or unsigned client evidence.
    async applyStatus(order: string, value: unknown) {
      const status = decodeProviderStatus(value);
      const payment = await repository.expected(order);
      if (!payment) throw new AuthError(404, 'NOT_FOUND');
      if (
        status.order !== order ||
        status.merchant !== config.merchantId ||
        payment.merchant_id !== config.merchantId ||
        adapter.merchantId !== config.merchantId ||
        status.amount !== payment.amount
      ) {
        await repository.reject(payment, status);
        throw new AuthError(422, 'PAYMENT_VERIFICATION_FAILED');
      }
      if (!(await repository.apply(payment, status)))
        throw new AuthError(422, 'PAYMENT_VERIFICATION_FAILED');
      return status;
    },
    async handle(body: unknown) {
      const notification = verifyNotification(body, config.serverKey);
      const payment = await repository.expected(notification.order);
      // Same acknowledgement for authenticated unknown orders; never create a
      // payment from a provider-supplied order or disclose booking identifiers.
      if (!payment) return;
      if (
        notification.merchant !== config.merchantId ||
        payment.merchant_id !== config.merchantId ||
        adapter.merchantId !== config.merchantId ||
        payment.amount !== notification.amount ||
        (payment.provider_transaction_id !== null &&
          payment.provider_transaction_id !== notification.transaction)
      ) {
        await repository.reject(payment, notification);
        throw new AuthError(422, 'PAYMENT_VERIFICATION_FAILED');
      }
      let status;
      try {
        status = decodeProviderStatus(
          await adapter.status(payment.provider_order_id),
        );
      } catch {
        throw new AuthError(503, 'PAYMENT_VERIFICATION_UNAVAILABLE');
      }
      if (
        status.order !== payment.provider_order_id ||
        status.merchant !== payment.merchant_id ||
        status.amount !== payment.amount ||
        status.transaction !== notification.transaction
      ) {
        await repository.reject(payment, status);
        throw new AuthError(422, 'PAYMENT_VERIFICATION_FAILED');
      }
      if (!(await repository.apply(payment, status)))
        throw new AuthError(422, 'PAYMENT_VERIFICATION_FAILED');
    },
  };
}
