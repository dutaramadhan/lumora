import { AuthError } from '../auth/auth.types.js';
import { object, uuid } from '../catalog/business-config.validation.js';
import { text } from './manual.validation.js';

export function resolutionInput(value: unknown) {
  const row = object(value, [
    'action',
    'expected_token',
    'approved',
    'reason',
    'policy_reference',
    'reference',
    'evidence_id',
  ]);
  if (
    (row.action !== 'REFUND' && row.action !== 'REBOOK') ||
    row.approved !== true ||
    typeof row.expected_token !== 'string' ||
    !/^[a-f0-9]{64}$/.test(row.expected_token)
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const evidence =
    row.evidence_id === undefined ? null : uuid(row.evidence_id).toLowerCase();
  const reference =
    row.reference === undefined
      ? evidence && 'evidence:' + evidence
      : text(row.reference, 200);
  if (!reference) throw new AuthError(400, 'INVALID_REQUEST');
  return {
    action: row.action,
    expected_token: row.expected_token,
    reason: text(row.reason, 500),
    policy_reference: text(row.policy_reference, 200),
    reference,
    evidence_id: evidence,
  };
}
export type ResolutionInput = ReturnType<typeof resolutionInput>;
