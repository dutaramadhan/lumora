import { isRentalQuantity } from '../../shared/rental-quantity.js';
import { AuthError } from '../auth/auth.types.js';
import { rentalPeriod } from '../../shared/rental-period.js';
import {
  MAX_MONEY,
  money,
  object,
  type BusinessPolicy,
} from './business-config.validation.js';
export function quote(
  policy: BusinessPolicy,
  revision: string,
  value: unknown,
  allowAdjustment = false,
  daily = false,
) {
  const input = object(value, [
    'rental_start',
    'rental_end',
    'quantity',
    'fulfillment',
    'payment_choice',
    ...(allowAdjustment ? ['adjustment', 'adjustment_reason'] : []),
  ]);
  const {
    start,
    end,
    days: duration,
  } = rentalPeriod(input.rental_start, input.rental_end);
  if (
    !daily &&
    ((policy.min_days !== null && duration < policy.min_days) ||
      (policy.max_days !== null && duration > policy.max_days))
  )
    throw new AuthError(400, 'INVALID_RENTAL_PERIOD');
  if (!isRentalQuantity(input.quantity))
    throw new AuthError(400, 'INVALID_REQUEST');
  if (input.payment_choice !== 'DP' && input.payment_choice !== 'FULL')
    throw new AuthError(400, 'INVALID_REQUEST');
  const fulfillment = object(input.fulfillment, ['method', 'region']);
  if (fulfillment.method !== 'PICKUP' && fulfillment.method !== 'DELIVERY')
    throw new AuthError(400, 'INVALID_REQUEST');
  let delivery = 0n,
    region: string | null = null;
  if (fulfillment.method === 'PICKUP') {
    if (!policy.pickup_enabled || fulfillment.region !== undefined)
      throw new AuthError(400, 'INVALID_REQUEST');
  } else {
    const found = policy.regions.find(
      (item) => item.code === fulfillment.region,
    );
    if (!found) throw new AuthError(400, 'DELIVERY_REGION_NOT_SUPPORTED');
    region = found.code;
    delivery = BigInt(found.fee);
  }
  const rate = policy.rates.find(
    (item) => item.days === (daily ? 1 : duration),
  );
  if (!rate || policy.deposit_per_unit === null)
    throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
  const adjustment =
    allowAdjustment && input.adjustment !== undefined
      ? BigInt(money(input.adjustment, true))
      : 0n;
  const reason = input.adjustment_reason;
  if (
    adjustment !== 0n &&
    (typeof reason !== 'string' ||
      !reason.trim() ||
      reason.length > 500 ||
      reason.includes('\0') ||
      Buffer.from(reason).toString('utf8') !== reason)
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  if (adjustment === 0n && reason !== undefined)
    throw new AuthError(400, 'INVALID_REQUEST');
  const subtotal =
      BigInt(rate.amount) *
      BigInt(input.quantity) *
      BigInt(daily ? duration : 1),
    total = subtotal + delivery + adjustment,
    deposit = BigInt(policy.deposit_per_unit) * BigInt(input.quantity);
  if (
    [subtotal, delivery, deposit, total].some(
      (amount) => amount < 0n || amount > MAX_MONEY,
    ) ||
    total === 0n
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const dp = (total * BigInt(policy.dp_percent) + 99n) / 100n;
  const initial = input.payment_choice === 'FULL' ? total : dp;
  return {
    schema_version: 1,
    configuration_version: revision,
    terms_version: revision,
    currency: 'IDR',
    rental_start: start,
    rental_end: end,
    rental_days: duration,
    quantity: input.quantity,
    fulfillment: { method: fulfillment.method, region },
    payment_choice: input.payment_choice,
    rental_subtotal: subtotal.toString(),
    delivery_fee: delivery.toString(),
    adjustment: adjustment.toString(),
    rental_total: total.toString(),
    dp_percent: policy.dp_percent,
    dp_due: dp.toString(),
    initial_payment: initial.toString(),
    remaining_after_initial_payment: (total - initial).toString(),
    deposit_expected: deposit.toString(),
  };
}
