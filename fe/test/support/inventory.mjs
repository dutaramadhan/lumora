import { ids } from './reservations.mjs';
export { ids };
export const stamp = '2026-11-09T05:00:00.123456Z';
export const unit = {
  id: ids.unit,
  code: 'ROTARY-001',
  condition: 'GOOD',
  is_active: true,
  version: 1,
  updated_at: stamp,
};
export const second = {
  ...unit,
  id: ids.second,
  code: 'ROTARY-002',
  condition: null,
  is_active: false,
};
export const maintenance = {
  id: ids.maintenance,
  start_date: '2091-11-05',
  end_date: '2091-11-09',
  status: 'ACTIVE',
  version: 1,
  reason: 'Perawatan sintetis',
  created_by: ids.actor,
  created_at: stamp,
  cancelled_at: null,
};
export const allocation = {
  id: ids.event,
  reservation_id: ids.booking,
  booking_code: 'LM-SYNTHETIC',
  rental_start: '2091-11-05',
  rental_end: '2091-11-06',
  status: 'CONFIRMED',
  allocation_state: 'RESERVED',
  handed_over_at: null,
  returned_at: null,
  inspection_cleared_at: null,
  created_at: stamp,
};
export const photo = {
  id: ids.other,
  unit_id: ids.unit,
  evidence_id: ids.terms,
  caption: 'Kondisi aktual unit sintetis',
  reason: 'Dokumentasi sintetis',
  actor_id: ids.actor,
  created_at: stamp,
};
export const summary = (u = unit) => ({
  unit: u,
  schedule: {
    current: [],
    next: allocation,
    next_maintenance: null,
    is_availability: false,
    physical_readiness: 'NOT_ASSERTED',
  },
});
export const envelope = (
  items,
  page = 1,
  total = items.length,
  page_size = 20,
) => ({ data: { items }, meta: { pagination: { page, page_size, total } } });
