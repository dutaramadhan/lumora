import { AdminApiError, createAdminTransport, record } from './admin';
import {
  reservationId,
  reservationStates,
  type ReservationState,
} from './reservation-admin';
export type FulfillmentAction = 'prepare' | 'ready' | 'handover' | 'collect';
export interface FulfillmentRow {
  id: string;
  code: string;
  status: ReservationState;
  version: number;
  quantity: number;
  fulfillment: 'PICKUP' | 'DELIVERY';
  rental_start: string;
  rental_end: string;
  customer_name: string;
  preferred_time: string | null;
  delivery_id: string | null;
  scheduled_date: string;
}
export interface NumberPage<T> {
  items: T[];
  page: number;
  page_size: number;
  has_more: boolean;
}
export interface FulfillmentUnit {
  id: string;
  unit_id: string;
  code: string;
  allocation_state: string;
  handed_over_at: string | null;
  returned_at: string | null;
  inspection_cleared_at: string | null;
  condition: 'GOOD' | 'MINOR_DAMAGE' | 'DAMAGED' | null;
  is_active: boolean;
}
export interface HandoverMovement {
  id: string;
  reservation_id: string;
  delivery_id: string;
  event_id: string;
  reservation_unit_id: string;
  recipient: string;
  occurred_at: string;
  evidence_id: string;
  actor_id: string;
}
export interface FulfillmentEvent {
  id: string;
  reservation_id: string;
  delivery_id: string;
  action: 'PREPARED' | 'READY' | 'HANDED_OVER';
  previous_status: ReservationState;
  next_status: ReservationState;
  actor_id: string;
  reason: string;
  recorded_at: string;
  skipped_statuses: string[];
}
export interface FulfillmentDetail {
  reservation: {
    id: string;
    code: string;
    status: ReservationState;
    version: number;
    quantity: number;
    rental_start: string;
    rental_end: string;
    dp_due: string;
  };
  customer: { full_name: string; whatsapp: string };
  fulfillment: {
    method: 'PICKUP' | 'DELIVERY';
    address: string | null;
    preferred_time: string | null;
  };
  delivery: {
    id: string;
    created_by: string;
    created_at: string;
    scheduled_at: string | null;
  } | null;
  units: FulfillmentUnit[];
  movements: HandoverMovement[];
  payments: {
    net_paid: string;
    rental_total: string;
    outstanding: string;
    review_attempts: string;
    unresolved_received_funds: string;
  };
  deposit: { expected_amount: string; held_amount: string };
  history: NumberPage<FulfillmentEvent>;
}
export interface DepositLedger {
  id: string | null;
  reservation_id: string;
  version: number;
  expected_amount: string;
  collected: string;
  used: string;
  refunded: string;
  held: string;
  status:
    'NOT_COLLECTED' | 'HELD' | 'REFUNDED' | 'PARTIALLY_USED' | 'FULLY_USED';
  claim_id: string | null;
}
export interface DepositEntry {
  id: string;
  movement_type: 'COLLECTED' | 'USED' | 'REFUNDED';
  amount: string;
  method: string | null;
  reference: string;
  evidence_id: string;
  actor_id: string;
  reason: string;
  occurred_at: string;
  recorded_at: string;
}
export interface DepositRead {
  ledger: DepositLedger;
  history: NumberPage<DepositEntry>;
}
const text = (v: unknown, max = 2500): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max)
    throw new TypeError('Invalid fulfillment response');
  return v;
};
const nullable = (v: unknown, max = 2500) => (v === null ? null : text(v, max));
const integer = (v: unknown, min = 1, max = 2147483647) => {
  if (!Number.isSafeInteger(v) || Number(v) < min || Number(v) > max)
    throw new TypeError('Invalid fulfillment integer');
  return v as number;
};
const flag = (v: unknown) => {
  if (typeof v !== 'boolean') throw new TypeError('Invalid fulfillment flag');
  return v;
};
function choice<T extends string>(v: unknown, values: readonly T[]): T {
  if (!values.includes(v as T))
    throw new TypeError('Invalid fulfillment state');
  return v as T;
}
export function fulfillmentMoney(v: unknown) {
  const s = text(v, 40);
  if (!/^(0|[1-9][0-9]*)$/.test(s))
    throw new TypeError('Invalid fulfillment money');
  return s;
}
function date(v: unknown) {
  const s = text(v, 10);
  if (
    !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(Date.parse(s + 'T00:00:00Z')) ||
    new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s
  )
    throw new TypeError('Invalid fulfillment date');
  return s;
}
function stamp(v: unknown) {
  const s = text(v, 40);
  if (
    !/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 19) !== s.slice(0, 19)
  )
    throw new TypeError('Invalid fulfillment instant');
  return s;
}
const maybeStamp = (v: unknown) => (v === null ? null : stamp(v));
function exactInstant(value: unknown) {
  const s = stamp(value);
  return s.slice(0, 19) + '.' + s.slice(20, -1).padEnd(6, '0') + 'Z';
}
const maybeId = (v: unknown) => (v === null ? null : reservationId(v));
function items(v: unknown, max = 100): unknown[] {
  if (!Array.isArray(v) || v.length > max)
    throw new TypeError('Invalid fulfillment collection');
  return v;
}
function unique<T extends { id: string }>(rows: T[]) {
  if (new Set(rows.map((r) => r.id)).size !== rows.length)
    throw new TypeError('Duplicate fulfillment identity');
  return rows;
}
function numberPage<T>(
  v: unknown,
  decode: (v: unknown) => T,
  expected: number,
): NumberPage<T> {
  const p = record(v),
    rows = items(p.items),
    page = integer(p.page, 1, 1000000),
    size = integer(p.page_size, 1, 100);
  if (page !== expected || rows.length > size)
    throw new TypeError('Invalid fulfillment page');
  return {
    items: rows.map(decode),
    page,
    page_size: size,
    has_more: flag(p.has_more),
  };
}
function period(o: Record<string, unknown>) {
  const start = date(o.rental_start),
    end = date(o.rental_end);
  if (start >= end) throw new TypeError('Invalid fulfillment period');
  return {
    rental_start: start,
    rental_end: end,
    quantity: integer(o.quantity),
  };
}
export function decodeFulfillmentList(
  v: unknown,
  page = 1,
): NumberPage<FulfillmentRow> {
  const d = record(record(v).data);
  if (d.is_availability !== false)
    throw new TypeError('Unsupported availability claim');
  const pagination = record(d.pagination);
  const result = numberPage(
    { ...pagination, items: d.items },
    (value) => {
      const r = record(value);
      return {
        id: reservationId(r.id),
        code: text(r.code, 64),
        status: choice(r.status, reservationStates),
        version: integer(r.version),
        ...period(r),
        fulfillment: choice(r.fulfillment, ['PICKUP', 'DELIVERY'] as const),
        customer_name: text(r.customer_name, 150),
        preferred_time: maybeStamp(r.preferred_time),
        delivery_id: maybeId(r.delivery_id),
        scheduled_date: date(r.scheduled_date),
      };
    },
    page,
  );
  unique(result.items);
  return result;
}
function movement(value: unknown, id: string): HandoverMovement {
  const r = record(value);
  if (r.reservation_id !== id || r.movement_type !== 'HANDOVER')
    throw new TypeError('Invalid movement scope');
  return {
    id: reservationId(r.id),
    reservation_id: id,
    delivery_id: reservationId(r.delivery_id),
    event_id: reservationId(r.event_id),
    reservation_unit_id: reservationId(r.reservation_unit_id),
    recipient: text(r.recipient, 150),
    occurred_at: stamp(r.occurred_at),
    evidence_id: reservationId(r.evidence_id),
    actor_id: reservationId(r.actor_id),
  };
}
export function decodeFulfillmentDetail(
  v: unknown,
  id: string,
  page = 1,
): FulfillmentDetail {
  const d = record(record(v).data),
    r = record(d.reservation),
    customer = record(d.customer),
    f = record(d.fulfillment),
    p = record(d.payments),
    dep = record(d.deposit);
  if (
    r.id !== id ||
    p.reservation_id !== id ||
    d.physical_readiness !== 'NOT_ASSERTED'
  )
    throw new TypeError('Invalid fulfillment scope');
  const reservation = {
    id,
    code: text(r.code, 64),
    status: choice(r.status, reservationStates),
    version: integer(r.version),
    ...period(r),
    dp_due: fulfillmentMoney(r.dp_due),
  };
  const units = unique(
    items(d.units, reservation.quantity).map((value) => {
      const u = record(value);
      return {
        id: reservationId(u.id),
        unit_id: reservationId(u.unit_id),
        code: text(u.code, 64),
        allocation_state: choice(u.allocation_state, [
          'HELD',
          'RESERVED',
          'HANDED_OVER',
          'RETURNED_PENDING_INSPECTION',
          'CLEARED',
          'RELEASED',
        ]),
        handed_over_at: maybeStamp(u.handed_over_at),
        returned_at: maybeStamp(u.returned_at),
        inspection_cleared_at: maybeStamp(u.inspection_cleared_at),
        condition:
          u.condition === null
            ? null
            : choice(u.condition, ['GOOD', 'MINOR_DAMAGE', 'DAMAGED'] as const),
        is_active: flag(u.is_active),
      };
    }),
  );
  if (
    units.length !== reservation.quantity ||
    new Set(units.map((u) => u.unit_id)).size !== units.length
  )
    throw new TypeError('Incomplete assignment');
  const method = choice(f.method, ['PICKUP', 'DELIVERY'] as const),
    address = nullable(f.address, 2000),
    preferred = maybeStamp(f.preferred_time);
  if (method === 'DELIVERY' && (!address || !preferred))
    throw new TypeError('Missing delivery destination');
  let delivery: FulfillmentDetail['delivery'] = null;
  if (d.delivery !== null) {
    const a = record(d.delivery);
    if (
      a.reservation_id !== id ||
      a.method !== method ||
      a.address !== address ||
      a.scheduled_at !== preferred
    )
      throw new TypeError('Invalid delivery identity');
    delivery = {
      id: reservationId(a.id),
      created_by: reservationId(a.created_by),
      created_at: stamp(a.created_at),
      scheduled_at: maybeStamp(a.scheduled_at),
    };
  }
  const movements = unique(
    items(d.movements, 2147483647).map((v) => movement(v, id)),
  );
  if (
    new Set(movements.map((m) => m.reservation_unit_id)).size !==
      movements.length ||
    movements.some(
      (m) =>
        !units.some((u) => u.id === m.reservation_unit_id) ||
        m.delivery_id !== delivery?.id,
    )
  )
    throw new TypeError('Invalid actual assignment');
  const history = numberPage(
    d.history,
    (value) => {
      const e = record(value),
        context = record(e.context);
      if (e.reservation_id !== id || e.delivery_id !== delivery?.id)
        throw new TypeError('Invalid event scope');
      return {
        id: reservationId(e.id),
        reservation_id: id,
        delivery_id: reservationId(e.delivery_id),
        action: choice(e.action, ['PREPARED', 'READY', 'HANDED_OVER'] as const),
        previous_status: choice(e.previous_status, reservationStates),
        next_status: choice(e.next_status, reservationStates),
        actor_id: reservationId(e.actor_id),
        reason: text(e.reason, 500),
        recorded_at: stamp(e.recorded_at),
        skipped_statuses:
          context.skipped_statuses === undefined
            ? []
            : items(context.skipped_statuses, 2).map((v) =>
                choice(v, ['PREPARING', 'READY']),
              ),
      };
    },
    page,
  );
  unique(history.items);
  return {
    reservation,
    customer: {
      full_name: text(customer.full_name, 150),
      whatsapp: text(customer.whatsapp, 20),
    },
    fulfillment: { method, address, preferred_time: preferred },
    delivery,
    units,
    movements,
    payments: {
      net_paid: fulfillmentMoney(p.net_paid),
      rental_total: fulfillmentMoney(p.rental_total),
      outstanding: fulfillmentMoney(p.outstanding),
      review_attempts: fulfillmentMoney(p.review_attempts),
      unresolved_received_funds: fulfillmentMoney(p.unresolved_received_funds),
    },
    deposit: {
      expected_amount: fulfillmentMoney(dep.expected_amount),
      held_amount: fulfillmentMoney(dep.held_amount),
    },
    history,
  };
}
export function decodeDepositLedger(value: unknown, id: string): DepositLedger {
  const d = record(value);
  if (d.reservation_id !== id || d.currency !== 'IDR')
    throw new TypeError('Invalid deposit scope');
  const ledger = {
    id: maybeId(d.id),
    reservation_id: id,
    version: integer(d.version, 0),
    expected_amount: fulfillmentMoney(d.expected_amount),
    collected: fulfillmentMoney(d.collected),
    used: fulfillmentMoney(d.used),
    refunded: fulfillmentMoney(d.refunded),
    held: fulfillmentMoney(d.held),
    status: choice(d.status, [
      'NOT_COLLECTED',
      'HELD',
      'REFUNDED',
      'PARTIALLY_USED',
      'FULLY_USED',
    ] as const),
    claim_id: maybeId(d.claim_id),
  };
  if (
    BigInt(ledger.collected) - BigInt(ledger.used) - BigInt(ledger.refunded) !==
      BigInt(ledger.held) ||
    (ledger.id === null &&
      (ledger.version !== 0 ||
        ledger.collected !== '0' ||
        ledger.claim_id !== null))
  )
    throw new TypeError('Invalid liability');
  return ledger;
}
export function decodeDepositRead(
  v: unknown,
  id: string,
  page = 1,
): DepositRead {
  const d = record(record(v).data),
    ledger = decodeDepositLedger(d.ledger, id),
    h = record(d.history);
  if (h.kind !== 'movements') throw new TypeError('Unexpected deposit history');
  const history = numberPage(
    h,
    (value) => {
      const e = record(value);
      if (e.deposit_id !== ledger.id)
        throw new TypeError('Invalid deposit movement');
      return {
        id: reservationId(e.id),
        movement_type: choice(e.movement_type, [
          'COLLECTED',
          'USED',
          'REFUNDED',
        ] as const),
        amount: fulfillmentMoney(e.amount),
        method: e.method === null ? null : text(e.method, 40),
        reference: text(e.reference, 200),
        evidence_id: reservationId(e.evidence_id),
        actor_id: reservationId(e.actor_id),
        reason: text(e.reason, 500),
        occurred_at: stamp(e.occurred_at),
        recorded_at: stamp(e.recorded_at),
      };
    },
    page,
  );
  unique(history.items);
  return { ledger, history };
}
export function createFulfillmentAdminClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  return {
    async list(q: URLSearchParams, signal?: AbortSignal) {
      return decodeFulfillmentList(
        await request(`/api/admin/deliveries?${q}`, signal ? { signal } : {}),
        Number(q.get('page') ?? 1),
      );
    },
    async detail(id: string, page = 1, signal?: AbortSignal) {
      return decodeFulfillmentDetail(
        await request(
          `/api/admin/reservations/${reservationId(id)}/fulfillment?page=${page}`,
          signal ? { signal } : {},
        ),
        id,
        page,
      );
    },
    async deposit(id: string, page = 1, signal?: AbortSignal) {
      return decodeDepositRead(
        await request(
          `/api/admin/reservations/${reservationId(id)}/deposits?page=${page}`,
          signal ? { signal } : {},
        ),
        id,
        page,
      );
    },
    async command(
      action: FulfillmentAction,
      id: string,
      body: Record<string, unknown>,
      key: string,
      csrf: string,
    ) {
      const path = action === 'collect' ? 'deposits/collect' : action,
        d = record(
          (
            await request(
              `/api/admin/reservations/${reservationId(id)}/${path}`,
              { method: 'POST', body, key, csrf },
            )
          ).data,
        );
      if (action === 'collect') {
        const ledger = decodeDepositLedger(d.ledger, id),
          ids = items(d.recorded_ids, 1);
        if (
          ledger.version !== Number(body.ledger_version) + 1 ||
          ids.length !== 1
        )
          throw new TypeError('Invalid collection receipt');
        reservationId(ids[0]);
        return { id };
      }
      const r = record(d.reservation);
      if (
        r.id !== id ||
        r.version !== Number(body.version) + 1 ||
        r.status !==
          (
            {
              prepare: 'PREPARING',
              ready: 'READY',
              handover: 'ON_RENT',
            } as const
          )[action]
      )
        throw new TypeError('Invalid command receipt');
      const delivery = reservationId(d.delivery_id),
        event = reservationId(d.event_id),
        moves = items(d.movements, 2147483647).map((v) => movement(v, id));
      if (action === 'handover') {
        const expected = items(body.units, 2147483647).map(record);
        if (
          moves.length !== expected.length ||
          new Set(moves.map((m) => m.reservation_unit_id)).size !==
            moves.length ||
          moves.some(
            (m) =>
              m.delivery_id !== delivery ||
              m.event_id !== event ||
              !expected.some(
                (u) =>
                  u.reservation_unit_id === m.reservation_unit_id &&
                  u.recipient === m.recipient &&
                  u.evidence_id === m.evidence_id &&
                  exactInstant(u.occurred_at) === exactInstant(m.occurred_at),
              ),
          )
        )
          throw new TypeError('Invalid handover receipt');
      } else if (moves.length) throw new TypeError('Unexpected movement');
      return { id };
    },
  };
}
const definitiveCodes = [
  'INVALID_REQUEST',
  'INVALID_IDEMPOTENCY_KEY',
  'INVALID_EVIDENCE',
  'RESERVATION_VERSION_CONFLICT',
  'DEPOSIT_VERSION_CONFLICT',
  'INVALID_STATUS_TRANSITION',
  'UNIT_ASSIGNMENT_CONFLICT',
  'INVENTORY_NOT_AVAILABLE',
  'PAYMENT_REQUIRED',
  'PAYMENT_REVIEW_REQUIRED',
  'DEPOSIT_REQUIRED',
  'HANDOVER_WINDOW_INVALID',
  'DEPOSIT_COLLECTION_CLOSED',
  'DEPOSIT_MOVEMENT_ALREADY_RECORDED',
  'BUSINESS_CONFIGURATION_REQUIRED',
];
export function definitiveFulfillmentFailure(e: unknown) {
  return (
    e instanceof AdminApiError &&
    [400, 409, 503].includes(e.status) &&
    definitiveCodes.includes(e.code)
  );
}
export function fulfillmentFailure(e: unknown) {
  if (e instanceof AdminApiError) {
    const messages: Record<string, string> = {
      RESERVATION_VERSION_CONFLICT:
        'Reservasi berubah. Formulir lama ditutup; muat dan tinjau data terbaru.',
      DEPOSIT_VERSION_CONFLICT:
        'Ledger deposit berubah. Muat ulang sebelum mencatat penerimaan lagi.',
      UNIT_ASSIGNMENT_CONFLICT:
        'Unit yang dialokasikan berubah. Tutup formulir dan tinjau alokasi terbaru.',
      INVENTORY_NOT_AVAILABLE:
        'Unit tidak aman diserahkan: periksa kondisi, maintenance serta pengembalian dan inspeksi sebelumnya.',
      PAYMENT_REQUIRED:
        'DP terverifikasi belum mencukupi atau waktu serah terima mendahului verifikasi. Periksa pembayaran; saldo akhir tidak harus lunas.',
      PAYMENT_REVIEW_REQUIRED:
        'Ada pembayaran yang memerlukan rekonsiliasi. Selesaikan review di workspace pembayaran terlebih dahulu.',
      DEPOSIT_REQUIRED:
        'Deposit aktual yang dipegang belum memenuhi syarat, atau pencatatannya mendahului penerimaan. Catat penerimaan yang benar sebelum serah terima.',
      HANDOVER_WINDOW_INVALID:
        'Waktu aktual tidak memenuhi periode atau jendela serah terima yang berlaku. Periksa waktu WIB dan tanggal sewa.',
      BUSINESS_CONFIGURATION_REQUIRED:
        'Kebijakan jadwal/serah terima belum tersedia. Tindakan ini tetap diblokir; tidak ada status yang diubah.',
      INVALID_STATUS_TRANSITION:
        'Tahap ini tidak dapat dijalankan dari kondisi sekarang. Muat ulang dan periksa urutan proses.',
      DEPOSIT_COLLECTION_CLOSED:
        'Pencatatan deposit sebelum handoff sudah ditutup. Periksa riwayat aktual; jangan membuat penerimaan ganda.',
      DEPOSIT_MOVEMENT_ALREADY_RECORDED:
        'Penerimaan dengan referensi atau bukti ini sudah tercatat. Periksa ledger sebelum mencoba lagi.',
      INVALID_EVIDENCE:
        'Bukti harus berupa gambar privat yang valid dan belum diarsipkan.',
      INVALID_REQUEST:
        'Periksa seluruh isian, batas jumlah, bukti dan waktu WIB.',
    };
    if (messages[e.code]) return messages[e.code]!;
    if (e.status === 401 || e.status === 403)
      return 'Sesi atau izin berubah. Verifikasi sesi sebelum melanjutkan.';
  }
  return 'Hasil belum dapat dipastikan. Perintah mungkin sudah tercatat; periksa data atau ulangi hanya permintaan yang sama.';
}
// Presentation conversion only; Express owns actual-time and operating policies.
export function wibInstant(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value))
    throw new Error('Isi tanggal dan waktu WIB yang valid.');
  const result = new Date(
    (value.length === 16 ? value + ':00' : value) + '+07:00',
  );
  if (
    !Number.isFinite(result.getTime()) ||
    new Date(result.getTime() + 7 * 3600000)
      .toISOString()
      .slice(0, value.length) !== value
  )
    throw new Error('Isi tanggal dan waktu WIB yang valid.');
  return result.toISOString();
}
