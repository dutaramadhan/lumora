import { isRentalQuantity } from '../availability-period';
import { createAdminTransport, record, AdminApiError } from './admin';
export const paymentStates = [
  'PENDING',
  'PAID',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
  'PAID_NEEDS_REVIEW',
] as const;
export type PaymentState = (typeof paymentStates)[number];
export interface PaymentRecord {
  id: string;
  reservation_id: string;
  booking_code: string | null;
  source: 'MIDTRANS' | 'MANUAL';
  kind: 'DP' | 'FULL' | 'FINAL';
  status: PaymentState;
  amount: string;
  method: string | null;
  reference: string | null;
  provider_order_id: string | null;
  created_by: string | null;
  created_at: string;
  received_at: string | null;
  verified_at: string | null;
  expires_at: string | null;
  evidence_id: string | null;
  receipt_reason: string | null;
}
export interface RefundRecord {
  id: string;
  payment_id: string;
  source: 'MIDTRANS' | 'MANUAL';
  status: 'PENDING' | 'VERIFIED' | 'CANCELLED' | 'FAILED';
  amount: string;
  method: string | null;
  reference: string | null;
  verification_reference: string | null;
  reason: string;
  refunded_at: string | null;
  verified_at: string | null;
  evidence_id: string | null;
  verification_evidence_id: string | null;
  requested_by: string;
  approved_by: string;
  verified_by: string | null;
}
export interface Balance {
  rental_total: string;
  net_paid: string;
  outstanding: string;
  verified_refunds: string;
  unresolved_received_funds: string;
  overpaid: string;
}
export interface BookingBalance {
  reservation: {
    id: string;
    code: string;
    status: string;
    rental_start: string;
    rental_end: string;
    quantity: number;
  };
  balance: Balance;
}
export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}
export interface PaymentEvent {
  id: string;
  source: string;
  outcome: string;
  reason_code: string;
  provider_status: string | null;
  created_at: string;
  actor_id: string | null;
}
export interface PaymentDetail extends BookingBalance {
  payment: PaymentRecord;
  refunds: Page<RefundRecord>;
  events: Page<PaymentEvent>;
}
export interface ReviewCase extends BookingBalance {
  state: 'OPEN' | 'RESOLVED';
  state_token: string;
  payments: {
    id: string;
    source: string;
    kind: string;
    status: string;
    amount: string;
  }[];
  payments_truncated: boolean;
  latest_resolution: {
    id: string;
    action: string;
    actor_id: string;
    reason: string;
    policy_reference: string;
    reference: string;
    created_at: string;
  } | null;
  task: { state: string; last_reason: string | null } | null;
}
const str = (v: unknown, max = 2000) => {
  if (typeof v !== 'string' || v.length > max)
    throw new TypeError('Invalid payment response');
  return v;
};
const nullable = (v: unknown) => (v === null ? null : str(v));
const id = (v: unknown) => {
  const s = str(v);
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s))
    throw new TypeError('Invalid identifier');
  return s;
};
const money = (v: unknown) => {
  const s = str(v, 40);
  if (!/^(0|[1-9][0-9]*)$/.test(s)) throw new TypeError('Invalid money');
  return s;
};
const receiptMoney = (v: unknown) => {
  const s = money(v);
  if (BigInt(s) <= 0n || BigInt(s) > 9223372036854775807n)
    throw new TypeError('Invalid receipt amount');
  return s;
};
const stamp = (v: unknown) => {
  const s = str(v);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(s) ||
    s.startsWith('0000') ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 19) !== s.slice(0, 19)
  )
    throw new TypeError('Invalid time');
  return s;
};
function enumeration<T extends string>(v: unknown, values: readonly T[]): T {
  if (!values.includes(v as T)) throw new TypeError('Invalid state');
  return v as T;
}
function balance(v: unknown): Balance {
  const b = record(v);
  return {
    rental_total: money(b.rental_total),
    net_paid: money(b.net_paid),
    outstanding: money(b.outstanding),
    verified_refunds: money(b.verified_refunds),
    unresolved_received_funds: money(b.unresolved_received_funds),
    overpaid: money(b.overpaid),
  };
}
function booking(v: unknown): BookingBalance {
  const d = record(v),
    r = record(d.reservation);
  const date = (v: unknown) => {
    const s = str(v);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
      s.startsWith('0000') ||
      !Number.isFinite(Date.parse(s + 'T00:00:00Z')) ||
      new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s
    )
      throw new TypeError('Invalid date');
    return s;
  };
  const start = date(r.rental_start),
    end = date(r.rental_end);
  if (!isRentalQuantity(r.quantity) || end <= start)
    throw new TypeError('Invalid booking');
  return {
    reservation: {
      id: id(r.id),
      code: str(r.code, 64),
      status: str(r.status, 40),
      rental_start: start,
      rental_end: end,
      quantity: r.quantity as number,
    },
    balance: balance(d.balance),
  };
}
function payment(v: unknown): PaymentRecord {
  const p = record(v);
  if (p.currency !== 'IDR') throw new TypeError('Invalid currency');
  return {
    id: id(p.id),
    reservation_id: id(p.reservation_id),
    booking_code: p.booking_code === undefined ? null : str(p.booking_code, 64),
    source: enumeration(p.source, ['MIDTRANS', 'MANUAL']),
    kind: enumeration(p.kind, ['DP', 'FULL', 'FINAL']),
    status: enumeration(p.status, paymentStates),
    amount: receiptMoney(p.amount),
    method: nullable(p.method),
    reference: nullable(p.reference),
    provider_order_id: nullable(p.provider_order_id),
    created_by: nullable(p.created_by),
    created_at: stamp(p.created_at),
    received_at: p.received_at === null ? null : stamp(p.received_at),
    verified_at: p.verified_at === null ? null : stamp(p.verified_at),
    expires_at: p.expires_at === null ? null : stamp(p.expires_at),
    evidence_id: nullable(p.evidence_id),
    receipt_reason: nullable(p.receipt_reason),
  };
}
function refund(v: unknown): RefundRecord {
  const f = record(v);
  return {
    id: id(f.id),
    payment_id: id(f.payment_id),
    source: enumeration(f.source, ['MANUAL', 'MIDTRANS']),
    status: enumeration(f.status, [
      'PENDING',
      'VERIFIED',
      'FAILED',
      'CANCELLED',
    ]),
    amount: receiptMoney(f.amount),
    method: nullable(f.method),
    reference: nullable(f.reference),
    verification_reference: nullable(f.verification_reference),
    reason: str(f.reason, 500),
    refunded_at: f.refunded_at === null ? null : stamp(f.refunded_at),
    verified_at: f.verified_at === null ? null : stamp(f.verified_at),
    evidence_id: nullable(f.evidence_id),
    verification_evidence_id: nullable(f.verification_evidence_id),
    requested_by: id(f.requested_by),
    approved_by: id(f.approved_by),
    verified_by: nullable(f.verified_by),
  };
}
function page<T>(v: unknown, decode: (v: unknown) => T, max = 50): Page<T> {
  const p = record(v);
  if (!Array.isArray(p.items) || p.items.length > max)
    throw new TypeError('Invalid page');
  return {
    items: p.items.map(decode),
    next_cursor: p.next_cursor === null ? null : str(p.next_cursor, 500),
  };
}
function review(v: unknown): ReviewCase {
  const d = record(v),
    r = d.latest_resolution === null ? null : record(d.latest_resolution),
    t = d.task === null ? null : record(d.task);
  const token = str(d.state_token, 64);
  if (!/^[a-f0-9]{64}$/.test(token)) throw new TypeError('Invalid case');
  if (!Array.isArray(d.payments)) throw new TypeError('Invalid case payments');
  return {
    ...booking(d),
    state: enumeration(d.state, ['OPEN', 'RESOLVED']),
    state_token: token,
    payments: d.payments.slice(0, 50).map((value) => {
      const p = record(value);
      return {
        id: id(p.id),
        source: enumeration(p.source, ['MANUAL', 'MIDTRANS']),
        kind: enumeration(p.kind, ['DP', 'FULL', 'FINAL']),
        status: enumeration(p.status, paymentStates),
        amount: money(p.amount),
      };
    }),
    payments_truncated: d.payments.length > 50,
    latest_resolution: r
      ? {
          id: id(r.id),
          action: str(r.action),
          actor_id: id(r.actor_id),
          reason: str(r.reason, 500),
          policy_reference: str(r.policy_reference, 200),
          reference: str(r.reference, 200),
          created_at: stamp(r.created_at),
        }
      : null,
    task: t
      ? { state: str(t.state), last_reason: nullable(t.last_reason) }
      : null,
  };
}
export function paymentAdminFailure(error: unknown) {
  if (error instanceof AdminApiError) {
    if (error.status === 401 || error.status === 403)
      return 'Akses ditolak atau sesi perlu diperiksa kembali.';
    if (error.status === 404)
      return 'Catatan pembayaran atau booking tidak ditemukan.';
    if (error.code === 'REVIEW_CASE_CHANGED')
      return 'Bukti kasus berubah. Tutup formulir, muat ulang kasus dan tinjau kembali sebelum memutuskan.';
    if (error.code === 'PROVIDER_REFUND_UNSUPPORTED')
      return 'Metode pembayaran ini tidak mendukung verifikasi refund provider. Tinjau pencatatan refund manual dengan bukti transfer yang sesuai.';
    if (error.status === 400)
      return 'Periksa isian, waktu WIB, nominal rupiah dan bukti yang dilampirkan.';
    if (error.status === 409)
      return 'Perintah belum dapat dilanjutkan. Periksa saldo, refund tertunda, bukti dan status kasus; jangan membuat perintah pengganti saat hasil sebelumnya belum pasti.';
    if (error.status === 422)
      return 'Bukti provider tidak cocok dengan pembayaran. Perlu pemeriksaan Owner.';
    if (error.status === 503)
      return 'Layanan atau kebijakan belum tersedia. Jangan menganggap pembayaran/refund selesai; periksa kembali catatan.';
  }
  return 'Hasil belum dapat dipastikan. Periksa catatan atau coba ulang perintah yang sama; jangan mencatat uang dua kali.';
}
export function createPaymentAdminClient(fetcher: typeof fetch = fetch) {
  const send = createAdminTransport(fetcher);
  const get = async (path: `/api/admin/${string}`, signal?: AbortSignal) =>
    record((await send(path, { ...(signal ? { signal } : {}) })).data);
  return {
    list: async (query: URLSearchParams, signal?: AbortSignal) =>
      page(await get(`/api/admin/payments?${query}`, signal), payment, 25),
    booking: async (code: string, signal?: AbortSignal) => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(code))
        throw new TypeError('Invalid code');
      const found = booking(
        await get(
          `/api/admin/payment-bookings/${encodeURIComponent(code)}`,
          signal,
        ),
      );
      if (found.reservation.code !== code)
        throw new TypeError('Mismatched booking');
      return found;
    },
    detail: async (
      value: string,
      events: string | null = null,
      refunds: string | null = null,
      signal?: AbortSignal,
    ): Promise<PaymentDetail> => {
      const query = new URLSearchParams();
      if (events) query.set('events_after', events);
      if (refunds) query.set('refunds_after', refunds);
      const d = await get(`/api/admin/payments/${id(value)}?${query}`, signal),
        p = payment(d.payment);
      if (p.id !== value) throw new TypeError('Mismatched payment');
      const b = booking(d),
        refundPage = page(d.refunds, refund, 25);
      if (
        b.reservation.id !== p.reservation_id ||
        refundPage.items.some((f) => f.payment_id !== p.id)
      )
        throw new TypeError('Mismatched ledger scope');
      return {
        ...b,
        payment: p,
        refunds: refundPage,
        events: page(d.events, (v) => {
          const e = record(v);
          return {
            id: id(e.id),
            source: str(e.source, 40),
            outcome: str(e.outcome, 40),
            reason_code: str(e.reason_code, 80),
            provider_status: nullable(e.provider_status),
            actor_id: nullable(e.actor_id),
            created_at: stamp(e.created_at),
          };
        }),
      };
    },
    cases: async (after: string | null, signal?: AbortSignal) => {
      const q = after ? '?after=' + encodeURIComponent(id(after)) : '';
      return page(
        await get(`/api/admin/payment-review-cases${q}`, signal),
        (v) => {
          const r = record(v);
          return {
            ...booking(r),
            state: enumeration(r.state, ['OPEN', 'RESOLVED']),
            state_token: str(r.state_token, 64),
          };
        },
        25,
      );
    },
    review: async (value: string, signal?: AbortSignal) => {
      const found = review(
        await get(`/api/admin/payment-review-cases/${id(value)}`, signal),
      );
      if (found.reservation.id !== value)
        throw new TypeError('Mismatched case');
      return found;
    },
    evidence: async (value: string, signal: AbortSignal) => {
      const response = await fetcher(`/api/admin/media/${id(value)}/content`, {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok)
        throw new AdminApiError(response.status, 'REQUEST_FAILED');
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(
          response.headers.get('content-type') ?? '',
        )
      )
        throw new TypeError('Invalid evidence');
      const blob = await response.blob();
      if (blob.size > 5 * 1024 * 1024) throw new TypeError('Invalid evidence');
      return blob;
    },
    command: async (
      path: `/api/admin/${string}`,
      body: unknown,
      csrf: string,
      key: string,
    ) => {
      const data = record(
        (await send(path, { method: 'POST', body, csrf, key })).data,
      );
      // Project only a bounded receipt identity, never arbitrary provider payloads.
      if (data.payment) return { id: id(record(data.payment).id) };
      if (data.refund) return { id: id(record(data.refund).id) };
      return { id: id(data.resolution_id) };
    },
    upload: async (file: File, csrf: string) => {
      if (
        file.size > 5 * 1024 * 1024 ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
      )
        throw new TypeError('Invalid evidence');
      const d = record(
        (
          await send('/api/admin/media/evidence', {
            method: 'POST',
            binary: file,
            csrf,
          })
        ).data,
      );
      if (d.kind !== 'EVIDENCE')
        throw new TypeError('Invalid evidence response');
      return id(d.id);
    },
  };
}
