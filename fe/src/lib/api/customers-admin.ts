import { isRentalQuantity } from '../availability-period';
import { createAdminTransport, record } from './admin';
import {
  reservationId,
  reservationStates,
  type ReservationState,
} from './reservation-admin';

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new TypeError('Invalid customer field');
  return value;
}
function date(value: unknown) {
  const day = text(value, 10);
  if (
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    throw new TypeError('Invalid rental date');
  return day;
}
function customer(value: unknown) {
  const r = record(value),
    whatsapp = text(r.whatsapp, 16);
  if (!/^\+[1-9]\d{1,14}$/.test(whatsapp))
    throw new TypeError('Invalid contact');
  return {
    id: reservationId(r.id),
    name: text(r.full_name, 150),
    whatsapp,
    email: r.email === null ? null : text(r.email, 254),
  };
}
function booking(value: unknown) {
  const r = record(value),
    start = date(r.rental_start),
    end = date(r.rental_end);
  const status = r.status as ReservationState;
  if (
    !reservationStates.includes(status) ||
    start >= end ||
    !isRentalQuantity(r.quantity) ||
    (r.fulfillment !== 'PICKUP' && r.fulfillment !== 'DELIVERY')
  )
    throw new TypeError('Invalid customer booking');
  return {
    id: reservationId(r.id),
    code: text(r.code, 64),
    start,
    end,
    status,
    quantity: r.quantity,
    method: r.fulfillment,
  };
}
function page<T extends { id: string }>(
  d: Record<string, unknown>,
  decode: (v: unknown) => T,
) {
  if (!Array.isArray(d.items) || d.items.length > 25)
    throw new TypeError('Invalid customer page');
  const items = d.items.map(decode),
    next = d.next_cursor;
  if (
    new Set(items.map((r) => r.id)).size !== items.length ||
    (next !== null &&
      (typeof next !== 'string' ||
        !/^[A-Za-z0-9_-]{1,1000}$/.test(next) ||
        items.length !== 25))
  )
    throw new TypeError('Invalid customer cursor');
  return { items, next };
}
export type CustomerSearch = { name: string; whatsapp: string };
export function createCustomersAdminClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  return {
    async list(
      search: CustomerSearch,
      after: string | null,
      signal: AbortSignal,
    ) {
      const params = new URLSearchParams();
      if (search.name) params.set('name', search.name);
      if (search.whatsapp) params.set('whatsapp', search.whatsapp);
      if (after) params.set('after', after);
      return page(
        record(
          (await request(`/api/admin/customers?${params}`, { signal })).data,
        ),
        customer,
      );
    },
    async history(id: string, after: string | null, signal: AbortSignal) {
      const params = new URLSearchParams();
      if (after) params.set('after', after);
      const d = record(
        (
          await request(
            `/api/admin/customers/${reservationId(id)}/history?${params}`,
            { signal },
          )
        ).data,
      );
      const profile = customer(d.customer);
      if (profile.id !== id) throw new TypeError('Invalid customer scope');
      return { profile, ...page(d, booking) };
    },
  };
}
