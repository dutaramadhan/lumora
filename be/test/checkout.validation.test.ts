import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkoutInput,
  normalizeWhatsapp,
} from '../src/modules/reservations/checkout.validation.js';
const terms = '11111111-1111-4111-8111-111111111111';
const valid = {
  product_slug: 'standing-rotary-premium',
  rental_start: '2090-11-05',
  rental_end: '2090-11-06',
  quantity: 1,
  customer: { full_name: ' Synthetic guest ', whatsapp: '0812-3456-7890' },
  event: { date: '2090-11-05' },
  fulfillment: { type: 'PICKUP' },
  payment_choice: 'DP',
  accepted_terms_version: terms,
};
test('only guest checkout accepts exact package and revision UUIDs', () => {
  const selection = {
    id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    revision_id: terms,
  };
  assert.throws(() => checkoutInput({ ...valid, package: selection }));
  assert.deepEqual(
    checkoutInput({ ...valid, package: selection }, true).package,
    {
      id: selection.id.toLowerCase(),
      revision_id: terms,
    },
  );
  assert.equal(Object.hasOwn(checkoutInput(valid, true), 'package'), false);
  for (const invalid of [null, { id: terms }, { ...selection, amount: '1' }])
    assert.throws(() => checkoutInput({ ...valid, package: invalid }, true));
});
test('WhatsApp syntax normalizes local/international presentation without asserting ownership or region', () => {
  for (const value of [
    '0812-3456-7890',
    '6281234567890',
    '+62 (812) 3456-7890',
  ])
    assert.equal(normalizeWhatsapp(value), '+6281234567890');
  assert.equal(normalizeWhatsapp('+44 7700 900123'), '+447700900123');
  for (const value of [
    '81234567890',
    '006281234567890',
    '+0001',
    '+1234567890123456',
    '+62abc',
    '+62\n8123',
    null,
  ])
    assert.throws(() => normalizeWhatsapp(value));
});
test('guest input canonicalizes optional notes/email and retains required immutable agreement fields', () => {
  const normalized = checkoutInput(valid);
  assert.equal(normalized.customer.full_name, 'Synthetic guest');
  assert.equal(normalized.customer.email, null);
  assert.equal(normalized.event.notes, null);
  for (const notes of [undefined, null, '', '  '])
    assert.deepEqual(
      checkoutInput({ ...valid, event: { ...valid.event, notes } }),
      normalized,
    );
  assert.equal(
    checkoutInput({
      ...valid,
      event: { date: '2088-02-29', notes: ' Event notes ' },
    }).event.notes,
    'Event notes',
  );
  assert.equal(
    checkoutInput({
      ...valid,
      customer: { ...valid.customer, email: ' Guest@example.test ' },
    }).customer.email,
    'Guest@example.test',
  );
});
test('delivery normalizes equivalent UTC instants without losing microseconds and requires configured region/address/time syntax', () => {
  const fulfillment = {
    type: 'DELIVERY',
    region: 'fixture',
    address: ' Fixture address ',
    preferred_time: '2090-11-05T09:00:00.123456+07:00',
  };
  const normalized = checkoutInput({ ...valid, fulfillment });
  assert.deepEqual(normalized.fulfillment, {
    type: 'DELIVERY',
    region: 'fixture',
    address: 'Fixture address',
    preferred_time: '2090-11-05T02:00:00.123456Z',
  });
  assert.deepEqual(
    checkoutInput({
      ...valid,
      fulfillment: {
        ...fulfillment,
        preferred_time: '2090-11-05T02:00:00.123456Z',
      },
    }),
    normalized,
  );
  for (const patch of [
    { region: undefined },
    { address: '' },
    { preferred_time: '2090-11-05T09:00:00' },
    { preferred_time: '2090-11-05T25:00:00Z' },
    { preferred_time: '2090-11-05T09:00:00+14:30' },
    { preferred_time: '2090-11-05T09:00:00.1234567Z' },
  ])
    assert.throws(() =>
      checkoutInput({ ...valid, fulfillment: { ...fulfillment, ...patch } }),
    );
});
test('unknown authority fields and invalid guest/date/quantity/consent/pickup inputs fail closed', () => {
  for (const patch of [
    { rental_end: '2090-11-05' },
    { quantity: 0 },
    { quantity: '1' },
    { payment_choice: 'FREE' },
    { accepted_terms_version: null },
    { rental_total: '1' },
    { package_id: 'unapproved' },
    { customer: { ...valid.customer, full_name: '' } },
    { customer: { ...valid.customer, email: 'invalid' } },
    { customer: { ...valid.customer, role: 'OWNER' } },
    { event: { date: '2090-02-30' } },
    { event: { date: '2090-11-05', notes: 123 } },
    { fulfillment: { type: 'PICKUP', region: 'fixture' } },
    { fulfillment: { type: 'PICKUP', preferred_time: '2090-11-05T00:00:00Z' } },
  ])
    assert.throws(() => checkoutInput({ ...valid, ...patch }));
});
