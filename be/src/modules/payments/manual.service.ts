import type { Pool } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import type { createAllocationService } from '../inventory/allocation.service.js';
import { uuid, object } from '../catalog/business-config.validation.js';
import type { MidtransSandboxConfig } from './midtrans.config.js';
import type { MidtransSandboxAdapter } from './midtrans.adapter.js';
import { createManualFinanceRepository } from './manual.repository.js';
import {
  manualReceipt,
  refundRequest,
  manualRefundProof,
  commandKey,
  fingerprint,
  cancellation,
  type ManualRefundProof,
} from './manual.validation.js';
import { verifyProviderRefund } from './refund.verification.js';

export async function createManualFinanceService(
  pool: Pool,
  config?: MidtransSandboxConfig,
  adapter?: Pick<MidtransSandboxAdapter, 'status' | 'merchantId'>,
  allocator?: ReturnType<typeof createAllocationService>,
) {
  const repository = createManualFinanceRepository(pool, allocator);
  await repository.checkSchema();
  return {
    receipt: (session: AdminSession, id: string, body: unknown, key: unknown) =>
      repository.receipt(
        session,
        uuid(id).toLowerCase(),
        manualReceipt(body),
        commandKey(key),
      ),
    request: (
      session: AdminSession,
      paymentId: string,
      body: unknown,
      key: unknown,
    ) =>
      repository.request(
        session,
        uuid(paymentId).toLowerCase(),
        refundRequest(body),
        commandKey(key),
      ),
    async verify(
      session: AdminSession,
      paymentId: string,
      refundId: string,
      body: unknown,
      key: unknown,
    ) {
      const p = uuid(paymentId).toLowerCase(),
        id = uuid(refundId).toLowerCase(),
        command = commandKey(key),
        snapshot = await repository.snapshot(session, p, id);
      let proof: ManualRefundProof | null = null;
      const manual = snapshot.refund.source === 'MANUAL';
      const input = manual ? manualRefundProof(body) : object(body, []);
      const request = fingerprint({ refund_id: id, proof: input });
      if (manual) proof = input as ManualRefundProof;
      else if (snapshot.refund.status === 'PENDING') {
        try {
          const payment = snapshot.payment,
            record = snapshot.refund;
          if (!config || !adapter)
            throw new AuthError(503, 'REFUND_VERIFICATION_UNAVAILABLE');
          const prefix = 'midtrans:' + config.merchantId + ':';
          if (
            payment.merchant_id !== config.merchantId ||
            adapter.merchantId !== config.merchantId ||
            !payment.provider_order_id ||
            !payment.provider_transaction_id ||
            !record.provider_refund_id?.startsWith(prefix) ||
            !record.reference
          )
            throw new AuthError(422, 'REFUND_VERIFICATION_FAILED');
          let response: unknown;
          try {
            response = await adapter.status(payment.provider_order_id);
          } catch {
            throw new AuthError(503, 'REFUND_VERIFICATION_UNAVAILABLE');
          }
          proof = verifyProviderRefund(response, {
            provider_order_id: payment.provider_order_id,
            provider_transaction_id: payment.provider_transaction_id,
            merchant_id: config.merchantId,
            amount: payment.amount,
            method: payment.method,
            refund_amount: record.amount,
            provider_refund_id: record.provider_refund_id.slice(prefix.length),
            reference: record.reference,
          });
        } catch (error) {
          await repository.failed(
            session,
            p,
            id,
            error instanceof AuthError && error.status === 422
              ? 'MISMATCH'
              : 'VERIFICATION_FAILED',
          );
          if (
            error instanceof AuthError &&
            [409, 422, 503].includes(error.status)
          )
            throw error;
          throw new AuthError(503, 'REFUND_VERIFICATION_UNAVAILABLE');
        }
      }
      return repository.verify(session, p, id, command, request, proof);
    },
    cancel(
      session: AdminSession,
      paymentId: string,
      refundId: string,
      body: unknown,
      key: unknown,
    ) {
      const input = cancellation(body);
      return repository.cancel(
        session,
        uuid(paymentId).toLowerCase(),
        uuid(refundId).toLowerCase(),
        commandKey(key),
        input.reason,
      );
    },
  };
}
