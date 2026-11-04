import assert from 'node:assert/strict';
import test from 'node:test';
import {
  policy,
  missingPolicy,
} from '../src/modules/catalog/business-config.validation.js';
import { quote } from '../src/modules/catalog/business-quote.js';
const fixture = () =>
  policy({
    purpose: 'SYNTHETIC',
    min_days: 1,
    max_days: 2,
    deposit_per_unit: '5',
    pickup_enabled: true,
    rates: [
      { days: 1, amount: '1' },
      { days: 2, amount: '9007199254740993' },
    ],
    regions: [],
    terms: {
      rental: 'Synthetic',
      deposit: 'Synthetic',
      cancellation: 'Synthetic',
      privacy: 'Synthetic',
    },
  });
const input = {
  rental_start: '2028-02-28',
  rental_end: '2028-02-29',
  quantity: 1,
  fulfillment: { method: 'PICKUP' },
  payment_choice: 'DP',
};
test('ceil 50 percent DP handles odd/even rupiah, full choice, deposit separation and values above JS safe integer', () => {
  const p = fixture();
  assert.deepEqual(missingPolicy(p), []);
  assert.equal(p.dp_percent, 50);
  const one = quote(p, 'test', input);
  assert.equal(one.dp_due, '1');
  assert.equal(one.remaining_after_initial_payment, '0');
  assert.equal(one.deposit_expected, '5');
  const two = quote(p, 'test', { ...input, quantity: 2 });
  assert.equal(two.rental_total, '2');
  assert.equal(two.dp_due, '1');
  assert.equal(two.remaining_after_initial_payment, '1');
  assert.equal(two.deposit_expected, '10');
  const large = quote(p, 'test', {
    ...input,
    rental_end: '2028-03-01',
    quantity: 2,
  });
  assert.equal(large.rental_total, '18014398509481986');
  assert.equal(large.dp_due, '9007199254740993');
  const full = quote(p, 'test', {
    ...input,
    rental_end: '2028-03-01',
    payment_choice: 'FULL',
  });
  assert.equal(full.initial_payment, '9007199254740993');
  assert.equal(full.remaining_after_initial_payment, '0');
});
test('exact duration table never extrapolates and local dates reject invalid/leap/time/zero/negative ranges', () => {
  for (const value of [
    { rental_start: '2027-02-29' },
    { rental_start: '2028-02-30' },
    { rental_start: '2028-02-28T00:00:00+07:00' },
    { rental_end: '2028-02-28' },
    { rental_end: '2028-02-27' },
    { rental_end: '2028-03-02' },
    { quantity: 0 },
    { quantity: '1' },
    { payment_choice: 'FINAL' },
  ])
    assert.throws(() => quote(fixture(), 'test', { ...input, ...value }), {
      status: 400,
    });
  const p = fixture();
  p.rates = [];
  assert.throws(() => quote(p, 'test', input), { status: 503 });
});
test('BIGINT bounds and canonical strings prevent rounding, floats, overflow and invalid adjustments', () => {
  for (const amount of [1, '01', '-1', '1.5', '1e3', '9223372036854775808'])
    assert.throws(
      () => policy({ ...fixture(), rates: [{ days: 1, amount }] }),
      { status: 400 },
    );
  const p = fixture();
  p.rates = [{ days: 1, amount: '9223372036854775807' }];
  assert.equal(quote(p, 'test', input).dp_due, '4611686018427387904');
  assert.throws(() => quote(p, 'test', { ...input, quantity: 2 }), {
    status: 400,
  });
  assert.throws(
    () =>
      quote(
        p,
        'test',
        { ...input, adjustment: '1', adjustment_reason: 'Overflow' },
        true,
      ),
    { status: 400 },
  );
  p.rates = [{ days: 1, amount: '1' }];
  p.deposit_per_unit = '9223372036854775807';
  assert.throws(() => quote(p, 'test', { ...input, quantity: 2 }), {
    status: 400,
  });
  assert.throws(
    () =>
      quote(
        p,
        'test',
        { ...input, adjustment: '-1', adjustment_reason: 'No zero rental' },
        true,
      ),
    { status: 400 },
  );
});
