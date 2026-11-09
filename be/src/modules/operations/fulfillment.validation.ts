import { AuthError } from '../auth/auth.types.js';
import {
  object,
  uuid,
  version,
} from '../catalog/business-config.validation.js';
import { instant, text as scalarText } from '../payments/manual.validation.js';
export type FulfillmentAction = 'prepare' | 'ready' | 'handover';
export function text(v: unknown, max: number) {
  const value = scalarText(v, max);
  if (Buffer.from(value).toString('utf8') !== value)
    throw new AuthError(400, 'INVALID_REQUEST');
  return value;
}
export function fulfillmentCommand(action: FulfillmentAction, value: unknown) {
  const r = object(
    value,
    action === 'handover'
      ? ['version', 'reason', 'units']
      : ['version', 'reason'],
  );
  const base = { version: version(r.version), reason: text(r.reason, 500) };
  if (action !== 'handover') return { ...base, units: [] };
  if (!Array.isArray(r.units) || r.units.length < 1 || r.units.length > 2)
    throw new AuthError(400, 'INVALID_REQUEST');
  const units = r.units
    .map((value) => {
      const u = object(value, [
        'reservation_unit_id',
        'recipient',
        'occurred_at',
        'evidence_id',
      ]);
      return {
        reservation_unit_id: uuid(u.reservation_unit_id).toLowerCase(),
        recipient: text(u.recipient, 150),
        occurred_at: instant(u.occurred_at),
        evidence_id: uuid(u.evidence_id).toLowerCase(),
      };
    })
    .sort((a, b) => a.reservation_unit_id.localeCompare(b.reservation_unit_id));
  if (new Set(units.map((u) => u.reservation_unit_id)).size !== units.length)
    throw new AuthError(400, 'INVALID_REQUEST');
  return { ...base, units };
}
export type FulfillmentCommand = ReturnType<typeof fulfillmentCommand>;
// Owner decisions on 9 Nov 2026. These do not approve operating windows/buffers.
export const handoverRules = {
  payment: 'DP_SNAPSHOT',
  pickup_skips_preparing_ready: true,
  reference: 'OWNER-2026-11-09-HANDOVER',
} as const;
export interface HandoffWindowFixture {
  purpose: 'SYNTHETIC';
  before_start_days: number;
  after_start_days: number;
  reference: string;
}
export function handoffWindow(value: HandoffWindowFixture | undefined) {
  if (
    !value ||
    value.purpose !== 'SYNTHETIC' ||
    process.env.NODE_ENV === 'production'
  )
    throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
  if (
    !Number.isInteger(value.before_start_days) ||
    !Number.isInteger(value.after_start_days) ||
    value.before_start_days < 0 ||
    value.before_start_days > 366 ||
    value.after_start_days < 0 ||
    value.after_start_days > 366
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return { ...value, reference: text(value.reference, 500) };
}
