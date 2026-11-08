import { createHash } from 'node:crypto';
import { AuthError } from '../auth/auth.types.js';
import { money, object, uuid } from '../catalog/business-config.validation.js';

export const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function commandKey(value: unknown) {
  try {
    return uuid(value).toLowerCase();
  } catch {
    throw new AuthError(400, 'INVALID_IDEMPOTENCY_KEY');
  }
}
export function text(value: unknown, max: number): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    [...value].some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value.trim();
}
export function instant(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(value) ||
    value.startsWith('0000')
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const time = Date.parse(value);
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 19) !== value.slice(0, 19)
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const [seconds, fraction = ''] = value.slice(0, -1).split('.');
  return seconds + '.' + fraction.padEnd(6, '0') + 'Z';
}
function amount(value: unknown) {
  const result = money(value);
  if (BigInt(result) <= 0n) throw new AuthError(400, 'INVALID_REQUEST');
  return result;
}
function evidence(row: Record<string, unknown>) {
  return row.evidence_id === undefined
    ? null
    : uuid(row.evidence_id).toLowerCase();
}
function reference(row: Record<string, unknown>, proof: string | null) {
  return row.reference === undefined
    ? proof
      ? 'evidence:' + proof
      : null
    : text(row.reference, 200);
}
export function manualReceipt(value: unknown) {
  const row = object(value, [
    'kind',
    'amount',
    'method',
    'received_at',
    'reference',
    'evidence_id',
    'reason',
    'confirmed_received',
  ]);
  if (
    typeof row.kind !== 'string' ||
    !['DP', 'FULL', 'FINAL'].includes(row.kind) ||
    row.confirmed_received !== true
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const proof = evidence(row),
    ref = reference(row, proof);
  if (!ref) throw new AuthError(400, 'INVALID_REQUEST');
  return {
    kind: row.kind as 'DP' | 'FULL' | 'FINAL',
    amount: amount(row.amount),
    method: text(row.method, 40),
    received_at: instant(row.received_at),
    reference: ref,
    evidence_id: proof,
    reason: text(row.reason, 500),
  };
}
export function refundRequest(value: unknown) {
  const row = object(value, [
    'source',
    'amount',
    'reason',
    'approved',
    'method',
    'reference',
    'evidence_id',
    'provider_refund_id',
  ]);
  if (
    typeof row.source !== 'string' ||
    !['MANUAL', 'MIDTRANS'].includes(row.source) ||
    row.approved !== true
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const proof = evidence(row),
    ref = reference(row, proof);
  if (!ref) throw new AuthError(400, 'INVALID_REQUEST');
  if (row.source === 'MANUAL' && row.provider_refund_id !== undefined)
    throw new AuthError(400, 'INVALID_REQUEST');
  let providerId: string | null = null;
  if (row.source === 'MIDTRANS') {
    if (
      row.method !== undefined ||
      typeof row.provider_refund_id !== 'string' ||
      !/^[1-9][0-9]{0,18}$/.test(row.provider_refund_id) ||
      BigInt(row.provider_refund_id) > 9223372036854775807n ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(ref)
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    providerId = row.provider_refund_id;
  }
  return {
    source: row.source as 'MANUAL' | 'MIDTRANS',
    amount: amount(row.amount),
    reason: text(row.reason, 500),
    method: row.source === 'MANUAL' ? text(row.method, 40) : null,
    reference: ref,
    evidence_id: proof,
    provider_refund_id: providerId,
  };
}
export function manualRefundProof(value: unknown) {
  const row = object(value, [
    'confirmed_refunded',
    'refunded_at',
    'reference',
    'evidence_id',
  ]);
  if (row.confirmed_refunded !== true)
    throw new AuthError(400, 'INVALID_REQUEST');
  const proof = evidence(row),
    ref = reference(row, proof);
  if (!ref) throw new AuthError(400, 'INVALID_REQUEST');
  return {
    refunded_at: instant(row.refunded_at),
    reference: ref,
    evidence_id: proof,
  };
}
export function cancellation(value: unknown) {
  const row = object(value, ['confirmed_not_disbursed', 'reason']);
  if (row.confirmed_not_disbursed !== true)
    throw new AuthError(400, 'INVALID_REQUEST');
  return { reason: text(row.reason, 500) };
}
export type ManualReceipt = ReturnType<typeof manualReceipt>;
export type RefundRequest = ReturnType<typeof refundRequest>;
export type ManualRefundProof = ReturnType<typeof manualRefundProof>;
