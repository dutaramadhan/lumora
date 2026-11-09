const fixtureTime = new Date().toISOString();
const holdExpiry = new Date(Date.parse(fixtureTime) + 30 * 60000).toISOString();
export const ids = {
  actor: '11111111-1111-4111-8111-111111111111',
  booking: '22222222-2222-4222-8222-222222222222',
  other: '33333333-3333-4333-8333-333333333333',
  unit: '44444444-4444-4444-8444-444444444444',
  second: '55555555-5555-4555-8555-555555555555',
  terms: '66666666-6666-4666-8666-666666666666',
  event: '77777777-7777-4777-8777-777777777777',
  maintenance: '88888888-8888-4888-8888-888888888888',
};
export const csrf = 'a'.repeat(64);
export const terms = {
  rental: 'Ketentuan sewa sintetis.',
  deposit: 'Jaminan sintetis terpisah.',
  cancellation: 'Pembatalan sintetis perlu alasan.',
  privacy: 'Data sintetis hanya untuk pengujian.',
};
export const unitChoices = [
  {
    id: ids.unit,
    code: 'ROTARY-001',
    condition: 'GOOD',
    is_active: true,
    version: 1,
  },
  {
    id: ids.second,
    code: 'ROTARY-002',
    condition: 'GOOD',
    is_active: true,
    version: 1,
  },
];
export function deposit(quantity = 2) {
  return {
    available: false,
    expected_amount: String(quantity * 1000),
    state: null,
    collected: null,
    used: null,
    refunded: null,
    reason: 'DEPOSIT_LEDGER_NOT_IMPLEMENTED',
  };
}
export function snapshot(
  request = {
    rental_start: '2091-11-05',
    rental_end: '2091-11-09',
    quantity: 2,
    payment_choice: 'DP',
    fulfillment: { method: 'PICKUP' },
  },
) {
  const days = Math.round(
      (Date.parse(request.rental_end) - Date.parse(request.rental_start)) /
        86400000,
    ),
    subtotal = BigInt(days) * 10000n * BigInt(request.quantity),
    fee = request.fulfillment.method === 'DELIVERY' ? 1000n : 0n,
    total = subtotal + fee,
    dp = (total + 1n) / 2n,
    initial = request.payment_choice === 'FULL' ? total : dp;
  return {
    schema_version: 1,
    configuration_version: ids.terms,
    terms_version: ids.terms,
    currency: 'IDR',
    ...request,
    rental_days: days,
    fulfillment: {
      ...request.fulfillment,
      region: request.fulfillment.region ?? null,
    },
    rental_subtotal: String(subtotal),
    delivery_fee: String(fee),
    adjustment: '0',
    rental_total: String(total),
    dp_percent: 50,
    dp_due: String(dp),
    initial_payment: String(initial),
    remaining_after_initial_payment: String(total - initial),
    deposit_expected: String(request.quantity * 1000),
  };
}
export function listRow() {
  return {
    id: ids.booking,
    code: 'LMR-RESERVATION-TEST',
    status: 'AWAITING_PAYMENT',
    version: 1,
    rental_start: '2091-11-05',
    rental_end: '2091-11-09',
    quantity: 2,
    created_at: fixtureTime,
    customer_name: 'Pemesan sintetis',
    fulfillment: 'PICKUP',
    rental_total: '80000',
    net_paid: '0',
    outstanding: '80000',
    unresolved_received_funds: '0',
    aggregate_payment_state: 'UNPAID',
    deposit: deposit(),
    units: unitChoices.map((u) => ({
      id: u.id,
      code: u.code,
      allocation_state: 'HELD',
    })),
  };
}
export function detail() {
  const r = listRow();
  return {
    reservation: {
      id: r.id,
      booking_code: r.code,
      status: r.status,
      version: r.version,
      rental_start: r.rental_start,
      rental_end: r.rental_end,
      quantity: r.quantity,
      created_at: r.created_at,
      updated_at: r.created_at,
      hold_expires_at: holdExpiry,
    },
    customer: {
      id: ids.other,
      full_name: r.customer_name,
      whatsapp: '+628111111111',
      email: 'synthetic@example.test',
      is_booking_snapshot: true,
    },
    event: { date: '2091-11-05', notes: 'Catatan acara sintetis' },
    fulfillment: { type: 'PICKUP', address: null, preferred_time: null },
    agreement: {
      pricing_snapshot: snapshot(),
      policy_snapshot: {
        schema_version: 1,
        configuration_version: ids.terms,
        terms_version: ids.terms,
        terms,
      },
      is_original_agreement: true,
    },
    allocations: unitChoices.map((u) => ({
      id: u.id,
      unit_id: u.id,
      code: u.code,
      condition: u.condition,
      is_active: true,
      allocation_state: 'HELD',
      handed_over_at: null,
      returned_at: null,
      inspection_cleared_at: null,
    })),
    payments: {
      reservation_id: r.id,
      rental_total: r.rental_total,
      gross_verified_received: '0',
      net_paid: '0',
      outstanding: r.outstanding,
      verified_refunds: '0',
      unresolved_received_funds: '0',
      overpaid: '0',
      aggregate_payment_state: 'UNPAID',
      pending_attempts: '0',
      review_attempts: '0',
    },
    deposit: deposit(),
    timeline: {
      items: [
        {
          id: ids.event,
          kind: 'BOOKING_CREATED',
          created_at: r.created_at,
          actor_id: null,
          context: {
            original_period: { start: r.rental_start, end: r.rental_end },
          },
        },
      ],
      next_cursor: null,
    },
  };
}
export function calendar(month = '2091-11') {
  const start = month + '-01',
    date = new Date(start + 'T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 1);
  const end = date.toISOString().slice(0, 10),
    bookingStart = month + '-05',
    bookingEnd = month + '-09';
  return {
    start,
    end,
    units: unitChoices.map((u) => ({
      ...u,
      unresolved_physical_history: u.id === ids.second,
    })),
    items: [
      {
        id: ids.event,
        unit_id: ids.unit,
        start_date: bookingStart,
        end_date: bookingEnd,
        kind: 'BOOKING',
        status: 'AWAITING_PAYMENT',
        context: {
          reservation_id: ids.booking,
          booking_code: 'LMR-RESERVATION-TEST',
          customer_name: 'Pemesan sintetis',
          allocation_state: 'HELD',
        },
      },
      {
        id: ids.maintenance,
        unit_id: ids.second,
        start_date: month + '-12',
        end_date: month + '-14',
        kind: 'MAINTENANCE',
        status: 'ACTIVE',
        context: { reason: 'Inspeksi sintetis', actor_id: ids.actor },
      },
    ],
    next_cursor: null,
    is_availability: false,
    physical_readiness: 'NOT_ASSERTED',
  };
}
export function publicProduct() {
  return {
    slug: 'standing-rotary-premium',
    content_revision: ids.terms,
    name: 'SANDBOX — Produk sintetis',
    description: 'Data uji',
    specifications: null,
    photos: [],
    configuration_readiness: { commercial_ready: true },
    published_rental_policy: {
      version: ids.terms,
      basis: 'PER_UNIT_EXACT_DURATION',
      min_days: 1,
      max_days: 4,
      dp_percent: 50,
      rates: [1, 2, 3, 4].map((days) => ({
        days,
        amount: String(days * 10000),
      })),
      terms: terms.rental,
    },
    deposit_policy: {
      version: ids.terms,
      per_unit: '1000',
      terms: terms.deposit,
    },
    service_regions: [
      { code: 'synthetic', label: 'Wilayah sintetis', fee: '1000' },
    ],
    terms: { version: ids.terms, ...terms },
  };
}
export function receipt(r = listRow()) {
  return {
    is_command_receipt: true,
    reservation: {
      id: r.id,
      booking_code: r.code,
      status: r.status,
      version: r.version,
      rental_start: r.rental_start,
      rental_end: r.rental_end,
      quantity: r.quantity,
      terms_version: ids.terms,
      hold_expires_at: holdExpiry,
      units: r.units.map((u) => ({
        unit_id: u.id,
        allocation_state: u.allocation_state,
        handed_over_at: null,
        returned_at: null,
        inspection_cleared_at: null,
      })),
    },
  };
}
