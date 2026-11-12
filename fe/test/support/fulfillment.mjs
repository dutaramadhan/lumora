import { ids, csrf } from './reservations.mjs';
export { ids, csrf };
export const stamp = '2026-11-09T05:00:00.123456Z';
export const envelope = (items) => ({
  page: 1,
  page_size: 20,
  has_more: false,
  items,
});
export function detail(method = 'PICKUP') {
  return {
    reservation: {
      id: ids.booking,
      code: 'LM-FULFILLMENT',
      status: 'CONFIRMED',
      version: 2,
      quantity: 2,
      rental_start: '2026-11-09',
      rental_end: '2026-11-10',
      dp_due: '2000',
    },
    customer: {
      full_name: 'Pelanggan sintetis privat',
      whatsapp: '081234000000',
    },
    fulfillment: {
      method,
      address:
        method === 'DELIVERY' ? 'Alamat pengiriman sintetis privat' : null,
      preferred_time: method === 'DELIVERY' ? stamp : null,
    },
    delivery: null,
    units: [ids.unit, ids.second].map((id, i) => ({
      id,
      unit_id: i ? ids.event : ids.maintenance,
      code: `ROTARY-00${i + 1}`,
      allocation_state: 'RESERVED',
      handed_over_at: null,
      returned_at: null,
      inspection_cleared_at: null,
      condition: 'GOOD',
      is_active: true,
    })),
    movements: [],
    payments: {
      reservation_id: ids.booking,
      rental_total: '4000',
      gross_verified_received: '2000',
      verified_refunds: '0',
      net_paid: '2000',
      outstanding: '2000',
      overpaid: '0',
      unresolved_received_funds: '0',
      aggregate_payment_state: 'PARTIALLY_PAID',
      pending_attempts: '0',
      review_attempts: '0',
    },
    deposit: { expected_amount: '2000', held_amount: '0' },
    history: envelope([]),
    physical_readiness: 'NOT_ASSERTED',
  };
}
export function deposits() {
  return {
    ledger: {
      id: null,
      reservation_id: ids.booking,
      currency: 'IDR',
      version: 0,
      expected_amount: '2000',
      collected: '0',
      used: '0',
      refunded: '0',
      held: '0',
      status: 'NOT_COLLECTED',
      claim_id: null,
    },
    history: { ...envelope([]), kind: 'movements' },
    assessment: null,
  };
}
export function row(d = detail()) {
  return {
    ...d.reservation,
    fulfillment: d.fulfillment.method,
    customer_name: d.customer.full_name,
    preferred_time: d.fulfillment.preferred_time,
    delivery_id: d.delivery?.id ?? null,
    scheduled_date: d.reservation.rental_start,
  };
}
export function stage(d, action, body) {
  const prior = d.reservation.status,
    next = { prepare: 'PREPARING', ready: 'READY', handover: 'ON_RENT' }[
      action
    ];
  d.delivery ??= {
    id: ids.other,
    reservation_id: ids.booking,
    method: d.fulfillment.method,
    address: d.fulfillment.address,
    scheduled_at: d.fulfillment.preferred_time,
    created_by: ids.actor,
    created_at: stamp,
  };
  d.reservation = {
    ...d.reservation,
    status: next,
    version: d.reservation.version + 1,
  };
  const moves =
    action === 'handover'
      ? body.units.map((u, i) => ({
          ...u,
          id: i ? ids.terms : ids.actor,
          reservation_id: ids.booking,
          delivery_id: ids.other,
          event_id: ids.event,
          movement_type: 'HANDOVER',
          actor_id: ids.actor,
        }))
      : [];
  if (moves.length) {
    d.movements = moves;
    d.units = d.units.map((u) => ({
      ...u,
      allocation_state: 'HANDED_OVER',
      handed_over_at: moves.find((m) => m.reservation_unit_id === u.id)
        .occurred_at,
    }));
  }
  d.history.items.unshift({
    id: ids.event,
    reservation_id: ids.booking,
    delivery_id: ids.other,
    action: { prepare: 'PREPARED', ready: 'READY', handover: 'HANDED_OVER' }[
      action
    ],
    previous_status: prior,
    next_status: next,
    actor_id: ids.actor,
    reason: body.reason,
    context: {
      skipped_statuses:
        action === 'handover' && prior === 'CONFIRMED'
          ? ['PREPARING', 'READY']
          : [],
    },
    recorded_at: stamp,
  });
  // Distinct events for sequential stage fixtures.
  d.history.items = d.history.items.map((e, i) => ({
    ...e,
    id: i === 0 ? ids.event : i === 1 ? ids.maintenance : ids.second,
  }));
  return {
    reservation: {
      id: ids.booking,
      booking_code: d.reservation.code,
      status: next,
      version: d.reservation.version,
    },
    delivery_id: ids.other,
    event_id: ids.event,
    movements: moves,
  };
}
