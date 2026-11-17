import { AdminApiError, createAdminTransport, record } from './admin';
import type { CheckoutRequest } from './checkout';
import type { Page, Balance } from './payment-admin';

export const reservationStates = [
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'PREPARING',
  'READY',
  'ON_RENT',
  'RETURNED',
  'COMPLETED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type ReservationState = (typeof reservationStates)[number];
const allocationStates = [
  'HELD',
  'RESERVED',
  'HANDED_OVER',
  'RETURNED_PENDING_INSPECTION',
  'CLEARED',
  'RELEASED',
] as const;
export interface UnitChoice {
  id: string;
  code: string;
}
export interface AssignedUnit extends UnitChoice {
  allocation_state: (typeof allocationStates)[number];
}
export interface ReservationRow {
  id: string;
  code: string;
  status: ReservationState;
  version: number;
  rental_start: string;
  rental_end: string;
  quantity: number;
  customer_name: string;
  fulfillment: 'PICKUP' | 'DELIVERY';
  rental_total: string;
  net_paid: string;
  outstanding: string;
  unresolved_received_funds: string;
  aggregate_payment_state: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID';
  units: AssignedUnit[];
}
export interface ReservationDetail {
  reservation: {
    id: string;
    booking_code: string;
    status: ReservationState;
    version: number;
    rental_start: string;
    rental_end: string;
    quantity: number;
    hold_expires_at: string | null;
  };
  customer: { full_name: string; whatsapp: string; email: string | null };
  event: { date: string; notes: string | null };
  fulfillment: {
    type: 'PICKUP' | 'DELIVERY';
    address: string | null;
    preferred_time: string | null;
  };
  agreement: {
    start: string;
    end: string;
    configuration_version: string;
    terms_version: string;
    prices: Record<
      | 'rental_subtotal'
      | 'delivery_fee'
      | 'rental_total'
      | 'dp_due'
      | 'deposit_expected',
      string
    >;
    terms: Record<'rental' | 'deposit' | 'cancellation' | 'privacy', string>;
  };
  allocations: (AssignedUnit & {
    handed_over_at: string | null;
    returned_at: string | null;
    inspection_cleared_at: string | null;
    condition: 'GOOD' | 'MINOR_DAMAGE' | 'DAMAGED' | null;
    is_active: boolean;
  })[];
  payments: Balance & {
    aggregate_payment_state: ReservationRow['aggregate_payment_state'];
    pending_attempts: string;
    review_attempts: string;
  };
  deposit: { expected_amount: string };
  timeline: Page<ReservationTimeline>;
}
export interface ReservationTimeline {
  id: string;
  kind: 'BOOKING_CREATED' | 'COMMAND' | 'PAYMENT_EVENT' | 'ACTIVITY';
  created_at: string;
  actor_id: string | null;
  action: string;
  reason: string | null;
  policy: string | null;
  change: { start: string; end: string } | null;
}
export interface CalendarEntry {
  id: string;
  unit_id: string;
  start_date: string;
  end_date: string;
  kind: 'BOOKING' | 'MAINTENANCE';
  status: string;
  reservation_id: string | null;
  booking_code: string | null;
  customer_name: string | null;
  allocation_state: string | null;
  reason: string | null;
}
export interface UnitCalendar extends Page<CalendarEntry> {
  start: string;
  end: string;
  units: (UnitChoice & {
    condition: string | null;
    is_active: boolean;
    unresolved_physical_history: boolean;
  })[];
}
export type ReservationCommand =
  'create' | 'reschedule' | 'cancel' | 'approve-without-payment';
export type ManualReservation = { booking: CheckoutRequest; reason: string };

function text(v: unknown, max = 10000): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max)
    throw new TypeError('Invalid reservation text');
  return v;
}
export function reservationId(v: unknown) {
  const s = text(v, 36);
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s))
    throw new TypeError('Invalid reservation ID');
  return s;
}
function enumeration<T extends string>(v: unknown, values: readonly T[]): T {
  if (!values.includes(v as T))
    throw new TypeError('Invalid reservation state');
  return v as T;
}
function integer(v: unknown, max = 2147483647) {
  if (!Number.isInteger(v) || Number(v) < 1 || Number(v) > max)
    throw new TypeError('Invalid reservation integer');
  return v as number;
}
function flag(v: unknown) {
  if (typeof v !== 'boolean') throw new TypeError('Invalid flag');
  return v;
}
function optional(v: unknown, max = 10000) {
  return v === null ? null : text(v, max);
}
function money(v: unknown) {
  const s = text(v, 40);
  if (!/^(0|[1-9][0-9]*)$/.test(s))
    throw new TypeError('Invalid reservation money');
  return s;
}
function date(v: unknown) {
  const s = text(v, 10);
  if (
    !/^[1-9][0-9]{3}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(Date.parse(s + 'T00:00:00Z')) ||
    new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s
  )
    throw new TypeError('Invalid reservation date');
  return s;
}
function stamp(v: unknown) {
  const s = text(v, 40);
  if (
    !/^[1-9][0-9]{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 19) !== s.slice(0, 19)
  )
    throw new TypeError('Invalid reservation time');
  return s;
}
function list(v: unknown, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max)
    throw new TypeError('Invalid reservation list');
  return v;
}
function cursor(v: unknown) {
  if (v === null) return null;
  const s = text(v, 1000);
  if (!/^[A-Za-z0-9_-]+$/.test(s))
    throw new TypeError('Invalid reservation cursor');
  return s;
}
function period(r: Record<string, unknown>) {
  const start = date(r.rental_start),
    end = date(r.rental_end);
  if (end <= start) throw new TypeError('Invalid period');
  return {
    rental_start: start,
    rental_end: end,
    quantity: integer(r.quantity),
  };
}
function unit(v: unknown): AssignedUnit {
  const u = record(v);
  return {
    id: reservationId(u.unit_id ?? u.id),
    code: text(u.code, 64),
    allocation_state: enumeration(u.allocation_state, allocationStates),
  };
}
function uniqueUnits(units: AssignedUnit[], quantity: number) {
  if (
    units.length !== quantity ||
    new Set(units.map((u) => u.id)).size !== quantity
  )
    throw new TypeError('Invalid assignment set');
  return units;
}
function deposit(v: unknown) {
  const d = record(v);
  if (
    d.available !== false ||
    d.state !== null ||
    d.collected !== null ||
    d.used !== null ||
    d.refunded !== null ||
    ![
      'DEPOSIT_LEDGER_NOT_IMPLEMENTED',
      'DEPOSIT_LEDGER_SEPARATE_ENDPOINT',
    ].includes(String(d.reason))
  )
    throw new TypeError('Unsupported deposit projection');
  return { expected_amount: money(d.expected_amount) };
}
function paymentState(v: unknown) {
  return enumeration(v, [
    'UNPAID',
    'PARTIALLY_PAID',
    'PAID',
    'OVERPAID',
  ] as const);
}
function page<T>(v: unknown, decode: (v: unknown) => T, max: number): Page<T> {
  const p = record(v);
  return {
    items: list(p.items, max).map(decode),
    next_cursor: cursor(p.next_cursor),
  };
}
export function decodeReservationList(value: unknown): Page<ReservationRow> {
  return page(
    record(value).data,
    (v) => {
      const r = record(v),
        p = period(r);
      deposit(r.deposit);
      return {
        id: reservationId(r.id),
        code: text(r.code, 64),
        status: enumeration(r.status, reservationStates),
        version: integer(r.version),
        ...p,
        customer_name: text(r.customer_name, 150),
        fulfillment: enumeration(r.fulfillment, ['PICKUP', 'DELIVERY']),
        rental_total: money(r.rental_total),
        net_paid: money(r.net_paid),
        outstanding: money(r.outstanding),
        unresolved_received_funds: money(r.unresolved_received_funds),
        aggregate_payment_state: paymentState(r.aggregate_payment_state),
        units: uniqueUnits(list(r.units, p.quantity).map(unit), p.quantity),
      };
    },
    25,
  );
}
function timeline(v: unknown): ReservationTimeline {
  const r = record(v),
    kind = enumeration(r.kind, [
      'BOOKING_CREATED',
      'COMMAND',
      'PAYMENT_EVENT',
      'ACTIVITY',
    ] as const),
    c = record(r.context);
  let action = 'Reservasi dibuat',
    reason: string | null = null,
    policy: string | null = null,
    change: ReservationTimeline['change'] = null;
  if (kind === 'COMMAND') {
    action = enumeration(c.action, [
      'MANUAL_CREATED',
      'RESCHEDULED',
      'CANCELLED',
      'UNPAID_APPROVED',
    ]);
    reason = text(c.reason, 500);
    policy = text(c.policy_reference, 200);
    const a = record(c.after);
    if (a.rental_start !== undefined) {
      const p = period(a);
      change = { start: p.rental_start, end: p.rental_end };
    }
  }
  if (kind === 'PAYMENT_EVENT') {
    action = text(c.outcome, 40) + ' · ' + text(c.reason_code, 64);
  }
  if (kind === 'ACTIVITY') action = text(c.action, 80);
  return {
    id: reservationId(r.id),
    kind,
    created_at: stamp(r.created_at),
    actor_id: r.actor_id === null ? null : reservationId(r.actor_id),
    action,
    reason,
    policy,
    change,
  };
}
export function decodeReservationDetail(
  value: unknown,
  expectedId: string,
): ReservationDetail {
  const d = record(record(value).data),
    r = record(d.reservation),
    p = period(r),
    a = record(d.agreement),
    price = record(a.pricing_snapshot),
    policy = record(a.policy_snapshot),
    terms = record(policy.terms),
    c = record(d.customer),
    e = record(d.event),
    f = record(d.fulfillment),
    b = record(d.payments);
  if (
    reservationId(r.id) !== expectedId ||
    reservationId(b.reservation_id) !== expectedId ||
    a.is_original_agreement !== true ||
    c.is_booking_snapshot !== true
  )
    throw new TypeError('Mismatched private reservation');
  const original = period(price);
  if (price.currency !== 'IDR' || original.quantity !== p.quantity)
    throw new TypeError('Invalid agreement');
  const units = list(d.allocations, 2147483647).map((v) => {
    const u = record(v);
    return {
      ...unit(u),
      handed_over_at:
        u.handed_over_at === null ? null : stamp(u.handed_over_at),
      returned_at: u.returned_at === null ? null : stamp(u.returned_at),
      inspection_cleared_at:
        u.inspection_cleared_at === null
          ? null
          : stamp(u.inspection_cleared_at),
      condition:
        u.condition === null
          ? null
          : enumeration(u.condition, ['GOOD', 'MINOR_DAMAGE', 'DAMAGED']),
      is_active: flag(u.is_active),
    };
  });
  uniqueUnits(units, p.quantity);
  const configuration = reservationId(price.configuration_version),
    termsVersion = reservationId(price.terms_version);
  if (
    configuration !== reservationId(policy.configuration_version) ||
    termsVersion !== reservationId(policy.terms_version)
  )
    throw new TypeError('Mismatched terms');
  return {
    reservation: {
      id: expectedId,
      booking_code: text(r.booking_code, 64),
      status: enumeration(r.status, reservationStates),
      version: integer(r.version),
      ...p,
      hold_expires_at:
        r.hold_expires_at === null ? null : stamp(r.hold_expires_at),
    },
    customer: {
      full_name: text(c.full_name, 150),
      whatsapp: text(c.whatsapp, 64),
      email: optional(c.email, 254),
    },
    event: { date: date(e.date), notes: optional(e.notes, 2500) },
    fulfillment: {
      type: enumeration(f.type, ['PICKUP', 'DELIVERY']),
      address: optional(f.address, 2000),
      preferred_time:
        f.preferred_time === null ? null : stamp(f.preferred_time),
    },
    agreement: {
      start: original.rental_start,
      end: original.rental_end,
      configuration_version: configuration,
      terms_version: termsVersion,
      prices: {
        rental_subtotal: money(price.rental_subtotal),
        delivery_fee: money(price.delivery_fee),
        rental_total: money(price.rental_total),
        dp_due: money(price.dp_due),
        deposit_expected: money(price.deposit_expected),
      },
      terms: {
        rental: text(terms.rental, 2500),
        deposit: text(terms.deposit, 2500),
        cancellation: text(terms.cancellation, 2500),
        privacy: text(terms.privacy, 2500),
      },
    },
    allocations: units,
    payments: {
      rental_total: money(b.rental_total),
      net_paid: money(b.net_paid),
      outstanding: money(b.outstanding),
      verified_refunds: money(b.verified_refunds),
      unresolved_received_funds: money(b.unresolved_received_funds),
      overpaid: money(b.overpaid),
      aggregate_payment_state: paymentState(b.aggregate_payment_state),
      pending_attempts: money(b.pending_attempts),
      review_attempts: money(b.review_attempts),
    },
    deposit: deposit(d.deposit),
    timeline: page(d.timeline, timeline, 50),
  };
}
export function decodeUnitCalendar(value: unknown): UnitCalendar {
  const d = record(record(value).data),
    start = date(d.start),
    end = date(d.end);
  if (
    start >= end ||
    d.is_availability !== false ||
    d.physical_readiness !== 'NOT_ASSERTED'
  )
    throw new TypeError('Invalid calendar boundary');
  const units = list(d.units, 100).map((v) => {
    const u = record(v);
    return {
      id: reservationId(u.id),
      code: text(u.code, 64),
      condition:
        u.condition === null
          ? null
          : enumeration(u.condition, ['GOOD', 'MINOR_DAMAGE', 'DAMAGED']),
      is_active: flag(u.is_active),
      unresolved_physical_history: flag(u.unresolved_physical_history),
    };
  });
  if (new Set(units.map((u) => u.id)).size !== units.length)
    throw new TypeError('Duplicate calendar units');
  const p = page(
    d,
    (v) => {
      const r = record(v),
        kind = enumeration(r.kind, ['BOOKING', 'MAINTENANCE'] as const),
        c = record(r.context),
        first = date(r.start_date),
        last = date(r.end_date),
        unitId = reservationId(r.unit_id);
      if (
        first >= last ||
        first >= end ||
        last <= start ||
        !units.some((u) => u.id === unitId)
      )
        throw new TypeError('Unscoped calendar entry');
      return {
        id: reservationId(r.id),
        unit_id: unitId,
        start_date: first,
        end_date: last,
        kind,
        status:
          kind === 'BOOKING'
            ? enumeration(r.status, reservationStates)
            : enumeration(r.status, ['ACTIVE']),
        reservation_id:
          kind === 'BOOKING' ? reservationId(c.reservation_id) : null,
        booking_code: kind === 'BOOKING' ? text(c.booking_code, 64) : null,
        customer_name: kind === 'BOOKING' ? text(c.customer_name, 150) : null,
        allocation_state:
          kind === 'BOOKING'
            ? enumeration(c.allocation_state, allocationStates)
            : null,
        reason: kind === 'MAINTENANCE' ? text(c.reason, 500) : null,
      };
    },
    100,
  );
  return { start, end, units, ...p };
}
function receipt(value: unknown, kind: ReservationCommand, expected?: string) {
  const d = record(record(value).data),
    r = record(d.reservation),
    p = period(r);
  if (
    d.is_command_receipt !== true ||
    (expected && reservationId(r.id) !== expected)
  )
    throw new TypeError('Invalid command receipt');
  const units = list(r.units, 2147483647).map((v) =>
    reservationId(record(v).unit_id),
  );
  if (units.length !== p.quantity || new Set(units).size !== p.quantity)
    throw new TypeError('Invalid receipt units');
  const status = enumeration(r.status, reservationStates);
  if (
    (kind === 'create' && status !== 'AWAITING_PAYMENT') ||
    (kind === 'cancel' && status !== 'CANCELLED') ||
    (kind === 'approve-without-payment' && status !== 'CONFIRMED') ||
    (kind === 'reschedule' &&
      !['AWAITING_PAYMENT', 'CONFIRMED', 'PREPARING', 'READY'].includes(status))
  )
    throw new TypeError('Unexpected command status');
  return { id: reservationId(r.id), code: text(r.booking_code, 64) };
}
export function createReservationAdminClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  return {
    list: async (query: URLSearchParams, signal?: AbortSignal) =>
      decodeReservationList(
        await request(
          `/api/admin/reservations?${query}`,
          signal ? { signal } : {},
        ),
      ),
    detail: async (id: string, after: string | null, signal?: AbortSignal) =>
      decodeReservationDetail(
        await request(
          `/api/admin/reservations/${reservationId(id)}${after ? '?timeline_after=' + encodeURIComponent(after) : ''}`,
          signal ? { signal } : {},
        ),
        id,
      ),
    calendar: async (query: URLSearchParams, signal?: AbortSignal) => {
      const d = decodeUnitCalendar(
        await request(`/api/admin/calendar?${query}`, signal ? { signal } : {}),
      );
      const next = new Date(d.start + 'T00:00:00Z');
      next.setUTCMonth(next.getUTCMonth() + 1);
      if (
        d.start !== query.get('month') + '-01' ||
        d.end !== next.toISOString().slice(0, 10) ||
        (query.has('unit_id') &&
          (d.units.length !== 1 || d.units[0]?.id !== query.get('unit_id')))
      )
        throw new TypeError('Mismatched calendar scope');
      return d;
    },
    units: async (signal?: AbortSignal) =>
      list(
        record(
          (await request('/api/admin/inventory', signal ? { signal } : {}))
            .data,
        ).items,
        100,
      ).map((v) => {
        const u = record(v);
        return { id: reservationId(u.id), code: text(u.code, 64) };
      }),
    command: async (
      kind: ReservationCommand,
      id: string | null,
      body: unknown,
      key: string,
      csrf: string,
    ) =>
      receipt(
        await request(
          kind === 'create'
            ? '/api/admin/reservations'
            : `/api/admin/reservations/${reservationId(id)}/${kind}`,
          { method: 'POST', body, key, csrf },
        ),
        kind,
        id ?? undefined,
      ),
  };
}
export function reservationFailure(error: unknown) {
  if (error instanceof AdminApiError) {
    const messages: Record<string, string> = {
      RESERVATION_VERSION_CONFLICT:
        'Data reservasi berubah. Muat ulang detail dan tinjau kembali sebelum mengirim perintah baru.',
      INVENTORY_NOT_AVAILABLE:
        'Unit untuk tanggal tersebut tidak lagi tersedia. Sesuaikan pilihan dan periksa kembali.',
      INVALID_STATUS_TRANSITION:
        'Kondisi reservasi atau riwayat unit tidak mengizinkan tindakan ini. Muat ulang detail.',
      PAYMENT_EXPIRED:
        'Hold sudah kedaluwarsa. Persetujuan atau perubahan tanggal tidak dapat memperpanjang hold.',
      PAYMENT_REVIEW_REQUIRED:
        'Pembayaran atau refund perlu ditinjau lebih dulu melalui bagian Pembayaran.',
      RESCHEDULE_POLICY_REQUIRED:
        'Perubahan tanggal ini belum didukung kebijakan yang disetujui. Periksa detail sebelum mencoba formulir baru.',
      BUSINESS_CONFIGURATION_REQUIRED:
        'Konfigurasi bisnis atau jadwal belum lengkap. Perintah belum dapat diproses.',
      PACKAGE_VERSION_CONFLICT:
        'Paket berubah atau ditarik. Pilih paket yang tersedia dan periksa biaya kembali.',
      TERMS_VERSION_CONFLICT:
        'Ketentuan berubah. Muat ulang ketentuan, periksa biaya dan setujui kembali.',
      IDEMPOTENCY_KEY_REUSED:
        'Kunci perintah tidak cocok. Jangan mengirim perintah baru sebelum hasil sebelumnya diperiksa.',
    };
    const message = messages[error.code];
    if (message) return message;
    if (error.status === 401 || error.status === 403)
      return 'Sesi atau izin berubah. Verifikasi sesi sebelum melanjutkan.';
    if (error.status === 404)
      return 'Reservasi tidak ditemukan atau tidak lagi dapat diakses.';
    if (error.status === 400)
      return 'Periksa tanggal, data wajib dan pilihan formulir.';
  }
  return 'Data atau hasil permintaan belum dapat dipastikan. Coba kembali; jangan mencatat perintah yang sama dengan formulir baru.';
}
export function definitiveReservationFailure(error: unknown) {
  return (
    error instanceof AdminApiError &&
    (error.status === 400 ||
      (error.status === 409 &&
        [
          'RESERVATION_VERSION_CONFLICT',
          'INVENTORY_NOT_AVAILABLE',
          'INVALID_STATUS_TRANSITION',
          'PAYMENT_EXPIRED',
          'PAYMENT_REVIEW_REQUIRED',
          'RESCHEDULE_POLICY_REQUIRED',
          'TERMS_VERSION_CONFLICT',
          'PACKAGE_VERSION_CONFLICT',
        ].includes(error.code)) ||
      (error.status === 503 &&
        [
          'BUSINESS_CONFIGURATION_REQUIRED',
          'RESCHEDULE_POLICY_REQUIRED',
        ].includes(error.code)))
  );
}
