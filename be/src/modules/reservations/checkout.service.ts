import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import { createAllocationService } from '../inventory/allocation.service.js';
import { createBusinessConfigRepository } from '../catalog/business-config.repository.js';
import { missingPolicy } from '../catalog/business-config.validation.js';
import { quote } from '../catalog/business-quote.js';
import { createRentalPackageRepository } from '../catalog/rental-package.repository.js';
import { packageQuote } from '../catalog/rental-package.service.js';
import { checkoutInput } from './checkout.validation.js';
import type { InitialPaymentService } from '../payments/snap.service.js';
import {
  createCheckoutRepository,
  checkoutQueries,
} from './checkout.repository.js';

export async function createCheckoutService(
  pool: Pool,
  allocator?: ReturnType<typeof createAllocationService>,
  payments?: InitialPaymentService,
) {
  const repository = createCheckoutRepository(pool),
    settings = createBusinessConfigRepository(pool),
    packages = createRentalPackageRepository(pool);
  await repository.checkSchema();
  return {
    async checkout(value: unknown, key: unknown) {
      const input = checkoutInput(value, true);
      if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{32,128}$/.test(key))
        throw new AuthError(400, 'INVALID_REQUEST');
      // Bootstrap has no approved scheduling boundary yet. Credentials alone
      // cannot enable holds; only explicit non-production fixture injection runs.
      if (!allocator || process.env.NODE_ENV === 'production')
        throw new AuthError(503, 'CHECKOUT_NOT_READY');
      const keyHash = createHash('sha256').update(key).digest('hex');
      // Keep one key namespace. Legacy input has no package property, so
      // pre-existing v1 digests replay and cannot be reused for a v2 request.
      const requestHash = createHash('sha256')
        .update('checkout-request:v1\0')
        .update(JSON.stringify(input))
        .digest('hex');
      const product = await repository.product();
      const held = await allocator.withProduct(product, async (tx) => {
        const queries = checkoutQueries(tx.client);
        const existing = await queries.replay(keyHash, requestHash);
        if (existing)
          return {
            receipt: existing,
            replayed: true,
            paymentId: await payments?.prepare(
              tx.client,
              existing,
              input.payment_choice,
              keyHash,
              requestHash,
              true,
            ),
          };
        const policy = await settings.checkoutPolicy(tx.client, product);
        if (
          !policy ||
          policy.purpose !== 'PRODUCTION' ||
          missingPolicy(policy).length
        )
          throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
        if (input.accepted_terms_version !== policy.id)
          throw new AuthError(409, 'TERMS_VERSION_CONFLICT');
        const quoteInput = {
          rental_start: input.rental_start,
          rental_end: input.rental_end,
          quantity: input.quantity,
          payment_choice: input.payment_choice,
          fulfillment:
            input.fulfillment.type === 'PICKUP'
              ? { method: 'PICKUP' }
              : { method: 'DELIVERY', region: input.fulfillment.region },
        };
        let snapshot:
          ReturnType<typeof quote> | ReturnType<typeof packageQuote>;
        if (input.package) {
          const revision = await packages.checkoutRevision(
            tx.client,
            product,
            input.package.id,
          );
          if (!revision || revision.id !== input.package.revision_id)
            throw new AuthError(409, 'PACKAGE_VERSION_CONFLICT');
          snapshot = packageQuote(
            policy,
            input.package.id,
            revision,
            quoteInput,
          );
        } else {
          snapshot = quote(policy, policy.id, quoteInput);
        }
        const result = await queries.create(
          product,
          input,
          snapshot,
          policy.terms,
          keyHash,
          requestHash,
        );
        await tx.allocate(result.id);
        await queries.audit(result.id);
        return {
          receipt: result.receipt,
          replayed: false,
          paymentId: await payments?.prepare(
            tx.client,
            result.receipt,
            input.payment_choice,
            keyHash,
            requestHash,
            false,
          ),
        };
      });
      // All provider work starts only after the complete hold/attempt commit.
      const serverTime = async () => {
        const time = (await pool.query('SELECT clock_timestamp()::text stamp'))
          .rows[0].stamp as string;
        return time.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');
      };
      if (payments && held.paymentId) {
        const payment = await payments.initiate(held.paymentId);
        return {
          receipt: {
            ...held.receipt,
            payment,
          },
          server_time: await serverTime(),
          replayed: held.replayed,
        };
      }
      return {
        receipt: held.receipt,
        server_time: await serverTime(),
        replayed: held.replayed,
      };
    },
  };
}
export type CheckoutService = Awaited<ReturnType<typeof createCheckoutService>>;
