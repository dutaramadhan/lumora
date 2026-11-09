import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collection,
  settlement,
} from '../src/modules/finance/deposit.validation.js';
const evidence = '11111111-1111-4111-8111-111111111111';
const receipt = {
  ledger_version: 0,
  amount: '9007199254740993',
  method: 'BANK_TRANSFER',
  reference: 'synthetic-reference',
  evidence_id: evidence,
  occurred_at: '2026-11-09T01:00:00.123456Z',
  reason: 'Synthetic proof',
  confirmed_received: true,
};
test('deposit validation keeps exact money, requires evidence/attestation and rejects malformed inputs', () => {
  assert.equal(collection(receipt).proof.amount, '9007199254740993');
  for (const patch of [
    { amount: 0 },
    { amount: '0' },
    { amount: '-1' },
    { amount: '01' },
    { amount: '9223372036854775808' },
    { ledger_version: -1 },
    { ledger_version: 2147483647 },
    { confirmed_received: false },
    { evidence_id: undefined },
    { occurred_at: '2026-02-31T00:00:00Z' },
    { reason: '\ud800' },
    { untrusted_total: '50' },
  ])
    assert.throws(() => collection({ ...receipt, ...patch }));
});
test('settlement distinguishes zero assessment, positive noncash use and explicitly confirmed refund', () => {
  const assessment = {
    ledger_version: 1,
    damage_amount: '0',
    assessment_reference: 'inspection agreement',
    policy_reference: 'signed synthetic terms',
    assessment_evidence_id: evidence,
    confirmed_assessment: true,
    reason: 'Synthetic assessment',
  };
  assert.equal(settlement(assessment).used, null);
  const cash = {
    amount: '10',
    method: 'CASH',
    reference: 'refund',
    evidence_id: evidence,
    occurred_at: receipt.occurred_at,
  };
  assert.throws(() => settlement({ ...assessment, refunded: cash }));
  assert.equal(
    settlement({ ...assessment, refunded: cash, confirmed_refunded: true })
      .refunded?.amount,
    '10',
  );
  assert.throws(() => settlement({ ...assessment, used: cash }));
  assert.throws(() =>
    settlement({
      ...assessment,
      used: { ...cash, method: undefined, amount: '0' },
    }),
  );
  assert.throws(() =>
    settlement({ ...assessment, confirmed_assessment: false }),
  );
});
