import { AuthError } from '../auth/auth.types.js';
import { money, object } from './business-config.validation.js';

export interface PackageContent {
  purpose: 'SYNTHETIC' | 'PRODUCTION';
  name: string | null;
  items: { name: string; quantity: number }[];
  rates: { days: number; amount: string }[];
}

function text(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 120 ||
    value.includes('\0') ||
    Buffer.from(value).toString('utf8') !== value ||
    !value.trim()
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value.trim();
}

export function packageContent(value: unknown): PackageContent {
  const input = object(value, ['purpose', 'name', 'items', 'rates']);
  if (
    (input.purpose !== 'SYNTHETIC' && input.purpose !== 'PRODUCTION') ||
    !Array.isArray(input.items) ||
    input.items.length > 30 ||
    !Array.isArray(input.rates) ||
    input.rates.length > 366
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const items = input.items.map((value: unknown) => {
    const item = object(value, ['name', 'quantity']);
    if (
      typeof item.quantity !== 'number' ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 100
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    return { name: text(item.name), quantity: item.quantity };
  });
  const rates = input.rates.map((value: unknown) => {
    const rate = object(value, ['days', 'amount']);
    if (
      typeof rate.days !== 'number' ||
      !Number.isInteger(rate.days) ||
      rate.days < 1 ||
      rate.days > 366
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    const amount = money(rate.amount);
    if (amount === '0') throw new AuthError(400, 'INVALID_REQUEST');
    return { days: rate.days, amount };
  });
  if (new Set(rates.map(({ days }) => days)).size !== rates.length)
    throw new AuthError(400, 'INVALID_REQUEST');
  return {
    purpose: input.purpose,
    name: input.name === null ? null : text(input.name),
    items,
    rates: rates.sort((a, b) => a.days - b.days),
  };
}

export function missingPackage(content: PackageContent) {
  return [
    ...(!content.name ? ['NAME_REQUIRED'] : []),
    ...(!content.items.length ? ['ITEMS_REQUIRED'] : []),
    ...(!content.rates.length ? ['RATES_REQUIRED'] : []),
  ];
}
