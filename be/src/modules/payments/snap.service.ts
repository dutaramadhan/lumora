import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import type { CheckoutReceipt } from '../reservations/checkout.repository.js';
import type { MidtransSandboxAdapter } from './midtrans.adapter.js';
import { SnapFailure, type SnapSession } from './midtrans.adapter.js';
import type { MidtransSandboxConfig } from './midtrans.config.js';
import { createSnapRepository } from './snap.repository.js';
export interface InitialPaymentService {
  prepare: (
    client: PoolClient,
    receipt: CheckoutReceipt,
    kind: 'DP' | 'FULL',
    key: string,
    request: string,
    replayed: boolean,
  ) => Promise<string>;
  initiate: (id: string) => Promise<{
    integration_status: 'READY';
    payment_id: string;
    order_id: string;
    status: 'PENDING';
    snap_token: string;
    redirect_url: string;
  }>;
}
export async function createSnapService(
  pool: Pool,
  config: MidtransSandboxConfig,
  adapter: MidtransSandboxAdapter,
  access?: (client: PoolClient, reservationId: string) => Promise<void>,
) {
  const repository = createSnapRepository(pool, access);
  await repository.checkSchema();
  const reconcile = async (id: string) => {
    const row = await repository.claimObservation(id);
    if (!row) return;
    // Diagnostic only. #40 verifies/records money, #41 owns release authority.
    // In particular a 404 never proves an unused Snap session does not exist.
    const observation = await adapter.observe(row);
    await repository.observed(id, observation);
  };
  const service: InitialPaymentService = {
    prepare: (client, receipt, kind, key, request, replayed) =>
      repository.prepare(
        client,
        receipt.reservation_id,
        kind,
        receipt.price.initial_payment,
        receipt.hold_expires_at,
        key,
        request,
        config,
        replayed,
      ),
    async initiate(id) {
      const row = await repository.claim(id);
      if (row.merchant_id !== adapter.merchantId) {
        if (row.claimed)
          await repository.failure(id, row.dispatch_id!, 'NOT_SENT');
        throw new AuthError(502, 'PAYMENT_PROVIDER_UNAVAILABLE');
      }
      if (!row.claimed) {
        if (row.state === 'READY' && row.snap_token && row.redirect_url)
          return {
            integration_status: 'READY',
            payment_id: id,
            order_id: row.provider_order_id,
            status: 'PENDING',
            snap_token: row.snap_token,
            redirect_url: row.redirect_url,
          };
        await reconcile(id);
        throw new AuthError(502, 'PAYMENT_PROVIDER_UNAVAILABLE');
      }
      let session: SnapSession | undefined;
      try {
        session = await adapter.create(row);
        if (!(await repository.success(id, row.dispatch_id!, session)))
          throw new AuthError(502, 'PAYMENT_PROVIDER_UNAVAILABLE');
        return {
          integration_status: 'READY',
          payment_id: id,
          order_id: row.provider_order_id,
          status: 'PENDING',
          snap_token: session.token,
          redirect_url: session.redirectUrl,
        };
      } catch (error) {
        await repository.failure(
          id,
          row.dispatch_id!,
          error instanceof SnapFailure ? error.kind : 'UNKNOWN',
          session,
        );
        throw new AuthError(502, 'PAYMENT_PROVIDER_UNAVAILABLE');
      }
    },
  };
  return { ...service, reconcile };
}
