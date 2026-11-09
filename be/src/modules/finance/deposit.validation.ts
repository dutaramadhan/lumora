import { money, object, uuid } from '../catalog/business-config.validation.js';
import { AuthError } from '../auth/auth.types.js';
import { instant, text as scalarText } from '../payments/manual.validation.js';
function text(value: unknown, max: number) {
  const s = scalarText(value, max);
  if (Buffer.from(s).toString('utf8') !== s)
    throw new AuthError(400, 'INVALID_REQUEST');
  return s;
}
export function ledgerVersion(v: unknown) {
  if (!Number.isSafeInteger(v) || Number(v) < 0 || Number(v) >= 2147483647)
    throw new AuthError(400, 'INVALID_REQUEST');
  return v as number;
}
function amount(v: unknown) {
  const s = money(v);
  if (BigInt(s) <= 0n) throw new AuthError(400, 'INVALID_REQUEST');
  return s;
}
function proof(v: unknown, cash: boolean) {
  const r = object(
    v,
    cash
      ? ['amount', 'method', 'reference', 'evidence_id', 'occurred_at']
      : ['amount', 'reference', 'evidence_id', 'occurred_at'],
  );
  return {
    amount: amount(r.amount),
    method: cash ? text(r.method, 40) : null,
    reference: text(r.reference, 200),
    evidence_id: uuid(r.evidence_id).toLowerCase(),
    occurred_at: instant(r.occurred_at),
  };
}
export function collection(v: unknown) {
  const r = object(v, [
    'ledger_version',
    'amount',
    'method',
    'reference',
    'evidence_id',
    'occurred_at',
    'reason',
    'confirmed_received',
  ]);
  const { ledger_version, reason, confirmed_received, ...p } = r;
  if (confirmed_received !== true) throw new AuthError(400, 'INVALID_REQUEST');
  return {
    ledger_version: ledgerVersion(ledger_version),
    reason: text(reason, 500),
    proof: proof(p, true),
  };
}
export function settlement(v: unknown) {
  const r = object(v, [
    'ledger_version',
    'damage_amount',
    'assessment_reference',
    'policy_reference',
    'assessment_evidence_id',
    'confirmed_assessment',
    'used',
    'refunded',
    'confirmed_refunded',
    'reason',
  ]);
  if (
    r.confirmed_assessment !== true ||
    (r.refunded !== undefined
      ? r.confirmed_refunded !== true
      : r.confirmed_refunded !== undefined)
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return {
    ledger_version: ledgerVersion(r.ledger_version),
    damage_amount: money(r.damage_amount),
    assessment_reference: text(r.assessment_reference, 200),
    policy_reference: text(r.policy_reference, 500),
    assessment_evidence_id: uuid(r.assessment_evidence_id).toLowerCase(),
    reason: text(r.reason, 500),
    used: r.used === undefined ? null : proof(r.used, false),
    refunded: r.refunded === undefined ? null : proof(r.refunded, true),
  };
}
export type DepositCollection = ReturnType<typeof collection>;
export type DepositSettlement = ReturnType<typeof settlement>;
export type DepositProof = DepositCollection['proof'];
