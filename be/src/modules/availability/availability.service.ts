import { isRentalQuantity } from '../../shared/rental-quantity.js';
import type { Pool } from 'pg';
import { rentalPeriod } from '../../shared/rental-period.js';
import { AuthError } from '../auth/auth.types.js';
import { createAllocationService } from '../inventory/allocation.service.js';
import { createAvailabilityRepository } from './availability.repository.js';

export async function createAvailabilityService(
  pool: Pool,
  allocator = createAllocationService(pool),
) {
  const repository = createAvailabilityRepository(pool);
  await repository.checkSchema();
  return {
    async check(value: unknown) {
      if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new AuthError(400, 'INVALID_REQUEST');
      const input = value as Record<string, unknown>;
      if (
        Object.keys(input).some(
          (key) => !['start', 'end', 'quantity'].includes(key),
        ) ||
        typeof input.quantity !== 'string' ||
        !/^[1-9][0-9]{0,9}$/.test(input.quantity) ||
        !isRentalQuantity(Number(input.quantity))
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      const { start, end, days } = rentalPeriod(input.start, input.end);
      const requested = Number(input.quantity);
      const product = await repository.product();
      return allocator.withProduct(product, async (tx) => {
        const limits = await repository.limits(tx.client, product);
        if (days < limits.min || days > limits.max)
          throw new AuthError(400, 'INVALID_RENTAL_PERIOD');
        const units = await tx.available({ start, end });
        return {
          start,
          end,
          requested_quantity: requested,
          available_quantity: units.length,
          can_fulfill: units.length >= requested,
          is_provisional: true,
        };
      });
    },
  };
}
export type AvailabilityService = Awaited<
  ReturnType<typeof createAvailabilityService>
>;
