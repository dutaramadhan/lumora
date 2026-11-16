import { isRentalQuantity } from '../availability-period';
import { ApiError } from './client';
import {
  PRODUCT_SLUG,
  decodePackageSnapshot,
  type PackageSnapshot,
} from './public-catalog';

export const reservationLabels = {
  AWAITING_PAYMENT: 'Menunggu pembayaran',
  CONFIRMED: 'Pesanan dikonfirmasi',
  PREPARING: 'Sedang disiapkan',
  READY: 'Siap diserahkan',
  ON_RENT: 'Sedang disewa',
  RETURNED: 'Barang dikembalikan',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
  EXPIRED: 'Reservasi kedaluwarsa',
} as const;
export interface Booking {
  id: string;
  code: string;
  status: keyof typeof reservationLabels;
  start: string;
  last: string;
  days: number;
  quantity: number;
  holdExpires: string | null;
  expires: string;
  csrf: string;
  agreement: { rental: string; dp: string; deposit: string };
  package?: PackageSnapshot;
  payments: RentalPayments | null;
  serverTime: string;
  receivedAt: number;
}
export interface RentalPayments {
  net_paid: string;
  outstanding: string;
  verified_refunds: string;
  unresolved_received_funds: string;
  overpaid: string;
  state: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID';
  pending_attempts: string;
  review_attempts: string;
  attempts: {
    id: string;
    kind: 'DP' | 'FULL' | 'FINAL';
    status:
      | 'PENDING'
      | 'PAID'
      | 'FAILED'
      | 'EXPIRED'
      | 'CANCELLED'
      | 'PAID_NEEDS_REVIEW';
    amount: string;
    expires_at: string | null;
  }[];
}
function rentalPayments(value: unknown): RentalPayments | null {
  if (value === undefined) return null;
  const p = object(value);
  if (
    p.currency !== 'IDR' ||
    !['UNPAID', 'PARTIALLY_PAID', 'PAID', 'OVERPAID'].includes(
      String(p.state),
    ) ||
    !Array.isArray(p.attempts) ||
    p.attempts.length > 10
  )
    throw new TypeError('Invalid rental payments');
  const amount = (v: unknown) => {
    if (typeof v !== 'string' || !/^(0|[1-9][0-9]{0,39})$/.test(v))
      throw new TypeError('Invalid aggregate');
    return v;
  };
  return {
    state: p.state as RentalPayments['state'],
    net_paid: amount(p.net_paid),
    outstanding: amount(p.outstanding),
    verified_refunds: amount(p.verified_refunds),
    unresolved_received_funds: amount(p.unresolved_received_funds),
    overpaid: amount(p.overpaid),
    pending_attempts: amount(p.pending_attempts),
    review_attempts: amount(p.review_attempts),
    attempts: p.attempts.map((value) => {
      const a = object(value);
      if (
        !['DP', 'FULL', 'FINAL'].includes(String(a.kind)) ||
        ![
          'PENDING',
          'PAID',
          'FAILED',
          'EXPIRED',
          'CANCELLED',
          'PAID_NEEDS_REVIEW',
        ].includes(String(a.status))
      )
        throw new TypeError('Invalid attempt');
      return {
        id: uuid(a.id),
        kind: a.kind as RentalPayments['attempts'][number]['kind'],
        status: a.status as RentalPayments['attempts'][number]['status'],
        amount: money(a.amount),
        expires_at: a.expires_at === null ? null : instant(a.expires_at),
      };
    }),
  };
}
export class BookingError extends ApiError {
  constructor(
    status: number,
    readonly retryAfter = 900,
  ) {
    super(status);
  }
}
function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Invalid booking response');
  return value as Record<string, unknown>;
}
function uuid(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
  )
    throw new TypeError('Invalid booking identifier');
  return value;
}
function instant(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[1-9][0-9]{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new TypeError('Invalid booking timestamp');
  return value;
}
function date(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[1-9][0-9]{3}-\d{2}-\d{2}$/.test(value) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  )
    throw new TypeError('Invalid booking date');
  return value;
}
function money(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^(0|[1-9][0-9]*)$/.test(value) ||
    value.length > 19 ||
    BigInt(value) > 9223372036854775807n
  )
    throw new TypeError('Invalid booking amount');
  return value;
}
export function decodeBooking(
  value: unknown,
  expected: { id?: string; code: string },
): Booking {
  const b = object(object(value).data),
    p = object(b.agreement_price),
    f = object(b.financials);
  const id = uuid(b.reservation_id),
    start = date(b.rental_start),
    end = date(b.rental_end);
  if (
    b.booking_code !== expected.code ||
    (expected.id && id !== expected.id) ||
    typeof b.status !== 'string' ||
    !Object.hasOwn(reservationLabels, b.status) ||
    !isRentalQuantity(b.quantity) ||
    end <= start ||
    object(b.product).slug !== PRODUCT_SLUG ||
    p.currency !== 'IDR' ||
    p.is_original_agreement !== true ||
    typeof b.csrf_token !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.csrf_token)
  )
    throw new TypeError('Mismatched booking scope');
  // Only the current #33 contract is supported. Ledger/review integration needs
  // an explicit decoder/UI update in its owning issue, never inferred zero/paid.
  if (
    f.available !== false ||
    [
      'net_paid',
      'outstanding',
      'deposit_collected',
      'deposit_used',
      'deposit_refunded',
    ].some((key) => f[key] !== null)
  )
    throw new TypeError('Unsupported financial contract');
  return {
    id,
    code: expected.code,
    status: b.status as Booking['status'],
    start,
    last: new Date(Date.parse(`${end}T00:00:00Z`) - 86400000)
      .toISOString()
      .slice(0, 10),
    days:
      (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
      86400000,
    quantity: b.quantity,
    holdExpires: b.hold_expires_at === null ? null : instant(b.hold_expires_at),
    expires: instant(b.context_expires_at),
    csrf: b.csrf_token,
    agreement: {
      rental: money(p.rental_total),
      dp: money(p.dp_due),
      deposit: money(p.deposit_expected),
    },
    ...(b.package === undefined
      ? {}
      : { package: decodePackageSnapshot(b.package) }),
    payments: rentalPayments(b.rental_payments),
    serverTime:
      b.server_time === undefined
        ? new Date().toISOString()
        : instant(b.server_time),
    receivedAt: Date.now(),
  };
}
export function createBookingClient(fetcher: typeof fetch = fetch) {
  async function transport(
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    csrf?: string,
  ) {
    const response = await fetcher(path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const retry = Number(response.headers.get('Retry-After'));
      throw new BookingError(
        response.status,
        Number.isInteger(retry) && retry > 0 && retry <= 86400 ? retry : 900,
      );
    }
    return response.json() as Promise<unknown>;
  }
  return {
    async lookup(code: string, whatsapp: string, signal?: AbortSignal) {
      const trimmed = code.trim();
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) throw new BookingError(404);
      return decodeBooking(
        await transport(
          '/api/booking/lookup',
          { booking_code: trimmed, whatsapp },
          signal,
        ),
        { code: trimmed },
      );
    },
    async read(id: string, code: string, signal?: AbortSignal) {
      uuid(id);
      return decodeBooking(
        await transport(`/api/booking/${id}`, undefined, signal),
        { id, code },
      );
    },
    async logout(csrf: string) {
      if (!/^[a-f0-9]{64}$/.test(csrf)) throw new TypeError('Invalid CSRF');
      const result = object(
        object(await transport('/api/booking/logout', {}, undefined, csrf))
          .data,
      );
      if (result.logged_out !== true)
        throw new TypeError('Invalid logout response');
    },
  };
}
export function bookingFailure(error: unknown) {
  if (error instanceof BookingError) {
    if (error.status === 401)
      return 'Sesi akses berakhir. Verifikasi kembali kode booking dan WhatsApp Anda.';
    if (error.status === 404)
      return 'Booking tidak dapat diverifikasi. Periksa kembali kode booking dan nomor WhatsApp Anda.';
    if (error.status === 429)
      return 'Terlalu banyak percobaan. Tunggu sebelum memverifikasi kembali.';
    if (error.status === 403)
      return 'Permintaan keamanan ditolak. Silakan verifikasi ulang.';
  }
  return 'Status booking belum dapat dimuat. Periksa koneksi Anda dan coba kembali.';
}
