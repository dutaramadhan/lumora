import type { Pool } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import type { MidtransSandboxConfig } from './midtrans.config.js';
import type { MidtransSandboxAdapter } from './midtrans.adapter.js';
import { createSnapService } from './snap.service.js';
import {
  authorizeFinal,
  createFinalRepository,
  type FinalActor,
  type FinalScheduleFixture,
} from './final.repository.js';

export async function createFinalService(
  pool: Pool,
  config: MidtransSandboxConfig,
  adapter: MidtransSandboxAdapter,
  schedule?: FinalScheduleFixture,
) {
  const repository = createFinalRepository(pool, config);
  await repository.checkSchema();
  const policy = schedule && { ...schedule };
  return {
    async create(actor: FinalActor, id: string, body: unknown, key: unknown) {
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      if (
        typeof key !== 'string' ||
        !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key)
      )
        throw new AuthError(400, 'INVALID_IDEMPOTENCY_KEY');
      const result = await repository.prepare(
        actor,
        id.toLowerCase(),
        key,
        policy,
      );
      const snap = await createSnapService(
        pool,
        config,
        adapter,
        (client, reservation) => authorizeFinal(client, actor, reservation),
      );
      return {
        payment: await snap.initiate(result.paymentId),
        replayed: result.replayed,
      };
    },
  };
}
