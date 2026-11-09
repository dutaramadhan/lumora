import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fulfillmentCommand,
  handoffWindow,
  handoverRules,
  type HandoffWindowFixture,
} from '../src/modules/operations/fulfillment.validation.js';
const id = '11111111-1111-4111-8111-111111111111';
const unit = {
  reservation_unit_id: id,
  recipient: 'Synthetic recipient',
  occurred_at: '2026-11-09T04:00:00.123456Z',
  evidence_id: id,
};
test('fulfillment commands accept explicit evidence and normalize timestamps without client policy/status authority', () => {
  assert.equal(
    fulfillmentCommand('handover', {
      version: 2,
      reason: ' Actual pickup ',
      units: [unit],
    }).units[0]?.occurred_at,
    unit.occurred_at,
  );
  for (const body of [
    { version: 1, reason: 'x', units: [] },
    { version: 0, reason: 'x', units: [unit] },
    { version: 1, reason: 'x', units: [unit, unit] },
    { version: 1, reason: 'x', units: [{ ...unit, evidence_id: undefined }] },
    {
      version: 1,
      reason: 'x',
      units: [{ ...unit, occurred_at: '2026-02-31T00:00:00Z' }],
    },
    { version: 1, reason: 'x', units: [unit], payment_override: true },
    { version: 1, reason: '\ud800', units: [unit] },
  ])
    assert.throws(() => fulfillmentCommand('handover', body));
  assert.throws(() =>
    fulfillmentCommand('prepare', { version: 1, reason: 'x', status: 'READY' }),
  );
});
test('Owner pickup and DP decisions do not enable unapproved production handoff windows', () => {
  assert.equal(handoverRules.payment, 'DP_SNAPSHOT');
  assert.equal(handoverRules.pickup_skips_preparing_ready, true);
  assert.throws(() => handoffWindow(undefined), {
    code: 'BUSINESS_CONFIGURATION_REQUIRED',
  });
  const window: HandoffWindowFixture = {
    purpose: 'SYNTHETIC',
    before_start_days: 0,
    after_start_days: 0,
    reference: 'Explicit test window',
  };
  assert.notEqual(handoffWindow(window), window);
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(() => handoffWindow(window), {
      code: 'BUSINESS_CONFIGURATION_REQUIRED',
    });
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  assert.throws(() => handoffWindow({ ...window, after_start_days: -1 }), {
    code: 'INVALID_REQUEST',
  });
});
