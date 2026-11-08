import assert from 'node:assert/strict';
import test from 'node:test';
import { resolutionInput } from '../src/modules/payments/review.validation.js';

test('review input requires explicit approval, optimistic token, bounded policy/reason and real evidence reference', () => {
  const base = {
    action: 'REBOOK',
    expected_token: 'a'.repeat(64),
    approved: true,
    reason: 'Reason',
    policy_reference: 'Recorded policy approval',
    reference: 'Proof',
  };
  assert.equal(resolutionInput(base).action, 'REBOOK');
  for (const patch of [
    { approved: false },
    { expected_token: 'bad' },
    { action: 'FORCE_RELEASE' },
    { reason: '\n' },
    { reason: 'a'.repeat(501) },
    { reference: '' },
    { status: 'PAID' },
    { amount: '10000' },
    { policy_reference: '' },
  ])
    assert.throws(() => resolutionInput({ ...base, ...patch }));
  const without = { ...base, reference: undefined };
  assert.throws(() => resolutionInput(without));
  assert.equal(
    resolutionInput({
      ...without,
      evidence_id: '11111111-1111-4111-8111-111111111111',
    }).reference,
    'evidence:11111111-1111-4111-8111-111111111111',
  );
});
