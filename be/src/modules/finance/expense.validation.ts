import { AuthError } from '../auth/auth.types.js';
import { money, object, uuid } from '../catalog/business-config.validation.js';
import { instant } from '../payments/manual.validation.js';
import { text } from '../operations/fulfillment.validation.js';

const categories = [
  'MAINTENANCE',
  'REPAIR',
  'CLEANING',
  'TRANSPORT',
  'DECORATION',
  'MARKETING',
  'OTHER',
];
export function category(value: unknown) {
  if (typeof value !== 'string' || !categories.includes(value))
    throw new AuthError(400, 'INVALID_REQUEST');
  return value;
}
export function expenseInput(value: unknown) {
  const r = object(value, [
    'category',
    'amount',
    'spent_at',
    'description',
    'evidence_id',
  ]);
  const amount = money(r.amount);
  if (amount === '0') throw new AuthError(400, 'INVALID_REQUEST');
  return {
    category: category(r.category),
    amount,
    spent_at: instant(r.spent_at),
    description: r.description == null ? null : text(r.description, 2500),
    evidence_id:
      r.evidence_id == null ? null : uuid(r.evidence_id).toLowerCase(),
  };
}
