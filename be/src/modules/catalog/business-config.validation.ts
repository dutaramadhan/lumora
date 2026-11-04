import { AuthError } from '../auth/auth.types.js';
export const MAX_MONEY = 9223372036854775807n;
export function object(value: unknown, allowed: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value as Record<string, unknown>;
}
export function version(value: unknown) {
  if (
    !Number.isSafeInteger(value) ||
    Number(value) < 1 ||
    Number(value) >= 2147483647
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value as number;
}
export function uuid(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      value,
    )
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value;
}
export function money(value: unknown, signed = false) {
  if (
    typeof value !== 'string' ||
    !(signed ? /^(0|-?[1-9][0-9]*)$/ : /^(0|[1-9][0-9]*)$/).test(value) ||
    value.length > 20
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const amount = BigInt(value);
  if (amount > MAX_MONEY || amount < -MAX_MONEY)
    throw new AuthError(400, 'INVALID_REQUEST');
  return value;
}
function text(value: unknown, max: number): string | null {
  if (value === null) return null;
  if (
    typeof value !== 'string' ||
    value.length > max ||
    value.includes('\0') ||
    Buffer.from(value).toString('utf8') !== value
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value.trim() || null;
}
function days(value: unknown): number | null {
  if (value === null) return null;
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 366)
    throw new AuthError(400, 'INVALID_REQUEST');
  return value as number;
}
export interface BusinessPolicy {
  purpose: 'SYNTHETIC' | 'PRODUCTION';
  min_days: number | null;
  max_days: number | null;
  dp_percent: number;
  deposit_per_unit: string | null;
  pickup_enabled: boolean;
  rates: { days: number; amount: string }[];
  regions: { code: string; label: string; fee: string }[];
  terms: {
    rental: string | null;
    deposit: string | null;
    cancellation: string | null;
    privacy: string | null;
  };
}
export function policy(value: unknown): BusinessPolicy {
  const input = object(value, [
    'purpose',
    'min_days',
    'max_days',
    'dp_percent',
    'deposit_per_unit',
    'pickup_enabled',
    'rates',
    'regions',
    'terms',
  ]);
  if (
    (input.purpose !== 'SYNTHETIC' && input.purpose !== 'PRODUCTION') ||
    typeof input.pickup_enabled !== 'boolean' ||
    !Array.isArray(input.rates) ||
    input.rates.length > 366 ||
    !Array.isArray(input.regions) ||
    input.regions.length > 50
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const minimum = days(input.min_days),
    maximum = days(input.max_days);
  if (minimum !== null && maximum !== null && minimum > maximum)
    throw new AuthError(400, 'INVALID_REQUEST');
  const percent = input.dp_percent === undefined ? 50 : input.dp_percent;
  if (
    !Number.isInteger(percent) ||
    Number(percent) < 1 ||
    Number(percent) > 100
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const rates = input.rates
    .map((item) => {
      const entry = object(item, ['days', 'amount']);
      const duration = days(entry.days);
      const amount = money(entry.amount);
      if (
        duration === null ||
        BigInt(amount) === 0n ||
        (minimum !== null && duration < minimum) ||
        (maximum !== null && duration > maximum)
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      return { days: duration, amount };
    })
    .sort((a, b) => a.days - b.days);
  if (new Set(rates.map((item) => item.days)).size !== rates.length)
    throw new AuthError(400, 'INVALID_REQUEST');
  const regions = input.regions
    .map((item) => {
      const entry = object(item, ['code', 'label', 'fee']);
      if (
        typeof entry.code !== 'string' ||
        !/^[a-z0-9][a-z0-9-]{0,39}$/.test(entry.code)
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      const label = text(entry.label, 100);
      if (!label) throw new AuthError(400, 'INVALID_REQUEST');
      return { code: entry.code, label, fee: money(entry.fee) };
    })
    .sort((a, b) => a.code.localeCompare(b.code));
  if (new Set(regions.map((item) => item.code)).size !== regions.length)
    throw new AuthError(400, 'INVALID_REQUEST');
  const terms = object(input.terms, [
    'rental',
    'deposit',
    'cancellation',
    'privacy',
  ]);
  return {
    purpose: input.purpose as BusinessPolicy['purpose'],
    min_days: minimum,
    max_days: maximum,
    dp_percent: percent as number,
    deposit_per_unit:
      input.deposit_per_unit === null ? null : money(input.deposit_per_unit),
    pickup_enabled: input.pickup_enabled,
    rates,
    regions,
    terms: {
      rental: text(terms.rental, 2500),
      deposit: text(terms.deposit, 2500),
      cancellation: text(terms.cancellation, 2500),
      privacy: text(terms.privacy, 2500),
    },
  };
}
export function missingPolicy(value: BusinessPolicy) {
  const missing: string[] = [];
  if (value.min_days === null) missing.push('MIN_DURATION_REQUIRED');
  if (value.max_days === null) missing.push('MAX_DURATION_REQUIRED');
  if (value.deposit_per_unit === null) missing.push('DEPOSIT_REQUIRED');
  if (!value.pickup_enabled && !value.regions.length)
    missing.push('FULFILLMENT_REQUIRED');
  for (const [key, content] of Object.entries(value.terms))
    if (!content) missing.push(`${key.toUpperCase()}_TERMS_REQUIRED`);
  if (
    value.min_days !== null &&
    value.max_days !== null &&
    Array.from(
      { length: value.max_days - value.min_days + 1 },
      (_, i) => i + value.min_days!,
    ).some((day) => !value.rates.some((rate) => rate.days === day))
  )
    missing.push('DURATION_RATES_REQUIRED');
  return missing;
}
