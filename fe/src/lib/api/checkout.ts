import { ApiError } from './client';
import {
  PRODUCT_SLUG,
  decodePackageSnapshot,
  type PackageSelection,
  type PackageSnapshot,
} from './public-catalog';
import { decodePaymentSession, type PaymentSession } from './payments';

export interface QuoteRequest {
  package?: PackageSelection;
  rental_start: string;
  rental_end: string;
  quantity: number;
  fulfillment: { method: 'PICKUP' } | { method: 'DELIVERY'; region: string };
  payment_choice: 'DP' | 'FULL';
}
export interface CheckoutRequest {
  product_slug: typeof PRODUCT_SLUG;
  rental_start: string;
  rental_end: string;
  quantity: number;
  customer: { full_name: string; whatsapp: string; email?: string };
  event: { date: string; notes?: string };
  fulfillment:
    | { type: 'PICKUP' }
    | {
        type: 'DELIVERY';
        region: string;
        address: string;
        preferred_time: string;
      };
  payment_choice: 'DP' | 'FULL';
  accepted_terms_version: string;
  package?: PackageSelection;
}
const priceFields = [
  'rental_subtotal',
  'delivery_fee',
  'rental_total',
  'dp_due',
  'initial_payment',
  'remaining_after_initial_payment',
  'deposit_expected',
] as const;
export type CheckoutPrice = Record<(typeof priceFields)[number], string>;
export interface CheckoutQuote extends CheckoutPrice, QuoteRequest {
  package?: PackageSnapshot;
  configuration_version: string;
  terms_version: string;
  rental_days: number;
}
export interface CreationReceipt {
  reservation_id: string;
  booking_code: string;
  created_at: string;
  hold_expires_at: string;
  price: CheckoutPrice;
  package?: PackageSnapshot;
  payment: PaymentSession | null;
  serverTime: string;
  receivedAt: number;
}
export class CheckoutError extends ApiError {
  constructor(
    status: number,
    readonly code: string,
  ) {
    super(status);
  }
}
function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Invalid checkout response');
  return value as Record<string, unknown>;
}
function uuid(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
  )
    throw new TypeError('Invalid identifier');
  return value;
}
function money(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^(0|[1-9][0-9]*)$/.test(value) ||
    value.length > 19 ||
    BigInt(value) > 9223372036854775807n
  )
    throw new TypeError('Invalid money');
  return value;
}
function price(value: unknown): CheckoutPrice {
  const p = object(value);
  if (p.currency !== 'IDR') throw new TypeError('Invalid currency');
  return Object.fromEntries(
    priceFields.map((key) => [key, money(p[key])]),
  ) as CheckoutPrice;
}
function matchedPackage(value: unknown, expected?: PackageSelection) {
  if (!expected && value === undefined) return undefined;
  const selection = decodePackageSnapshot(value);
  if (
    selection.id !== expected?.id ||
    selection.revision_id !== expected.revision_id
  )
    throw new TypeError('Mismatched package revision');
  return selection;
}
export function decodeQuote(
  value: unknown,
  request: QuoteRequest,
): CheckoutQuote {
  const data = object(object(value).data);
  const q = data.snapshot === undefined ? data : object(data.snapshot),
    f = object(q.fulfillment);
  if (
    q.schema_version !== (request.package ? 2 : 1) ||
    q.rental_start !== request.rental_start ||
    q.rental_end !== request.rental_end ||
    q.quantity !== request.quantity ||
    q.payment_choice !== request.payment_choice ||
    f.method !== request.fulfillment.method ||
    f.region !==
      (request.fulfillment.method === 'DELIVERY'
        ? request.fulfillment.region
        : null) ||
    q.terms_version !== q.configuration_version ||
    !Number.isSafeInteger(q.rental_days) ||
    Number(q.rental_days) < 1
  )
    throw new TypeError('Mismatched quote');
  const { package: selection, ...details } = request;
  const snapshot = matchedPackage(q.package, selection);
  return {
    ...details,
    ...(snapshot && { package: snapshot }),
    ...price(q),
    configuration_version: uuid(q.configuration_version),
    terms_version: uuid(q.terms_version),
    rental_days: q.rental_days as number,
  };
}
function instant(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[1-9][0-9]{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new TypeError('Invalid instant');
  return value;
}
export function decodeReceipt(
  value: unknown,
  request: CheckoutRequest,
): CreationReceipt {
  const r = object(object(value).data),
    payment = object(r.payment);
  // This remains a historical creation receipt. A validated payment capability
  // authorizes a handoff only, never paid/current reservation state.
  if (
    r.is_creation_receipt !== true ||
    r.creation_status !== 'AWAITING_PAYMENT' ||
    r.rental_start !== request.rental_start ||
    r.rental_end !== request.rental_end ||
    r.quantity !== request.quantity ||
    typeof r.booking_code !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(r.booking_code) ||
    !['NOT_INTEGRATED', 'READY'].includes(String(payment.integration_status))
  )
    throw new TypeError('Invalid creation receipt');
  const created = instant(r.created_at),
    expires = instant(r.hold_expires_at);
  const snapshot = matchedPackage(r.package, request.package);
  if (Date.parse(expires) <= Date.parse(created))
    throw new TypeError('Invalid hold deadline');
  if (
    payment.integration_status === 'NOT_INTEGRATED' &&
    (payment.snap_token !== null || payment.redirect_url !== null)
  )
    throw new TypeError('Invalid payment');
  return {
    reservation_id: uuid(r.reservation_id),
    booking_code: r.booking_code,
    created_at: created,
    hold_expires_at: expires,
    price: price(r.price),
    ...(snapshot && { package: snapshot }),
    payment:
      payment.integration_status === 'READY'
        ? decodePaymentSession(payment)
        : null,
    serverTime:
      object(value).server_time === undefined
        ? new Date().toISOString()
        : instant(object(value).server_time),
    receivedAt: Date.now(),
  };
}
export function createCheckoutClient(fetcher: typeof fetch = fetch) {
  async function post(
    path: string,
    body: unknown,
    signal?: AbortSignal,
    key?: string,
  ) {
    const response = await fetcher(path, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: JSON.stringify(body),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      let code = '';
      try {
        const e = object(object(await response.json()).error);
        if (typeof e.code === 'string' && /^[A-Z_]{1,80}$/.test(e.code))
          code = e.code;
      } catch {
        /* Ignore private/untrusted error bodies. */
      }
      throw new CheckoutError(response.status, code);
    }
    const value = (await response.json()) as unknown;
    return path === '/api/reservations/checkout'
      ? {
          ...object(value),
          server_time: response.headers.get('X-Server-Time') ?? undefined,
        }
      : value;
  }
  return {
    async quote(request: QuoteRequest, signal?: AbortSignal) {
      const { package: selection, ...quote } = request;
      const productPath = `/api/products/${PRODUCT_SLUG}`;
      return decodeQuote(
        await (selection
          ? post(
              `${productPath}/packages/${uuid(selection.id)}/quote`,
              {
                revision_id: uuid(selection.revision_id),
                quote,
              },
              signal,
            )
          : post(`${productPath}/quote`, quote, signal)),
        request,
      );
    },
    async checkout(request: CheckoutRequest, key: string) {
      uuid(key);
      return decodeReceipt(
        await post('/api/reservations/checkout', request, undefined, key),
        request,
      );
    },
  };
}

// These failures mean this call did not create a booking. They cannot resolve
// an earlier uncertain call; the UI must retain that original attempt/key.
export function isDefinitiveFailure(error: unknown) {
  return (
    error instanceof CheckoutError &&
    ((error.status === 400 &&
      [
        'INVALID_REQUEST',
        'INVALID_RENTAL_PERIOD',
        'DELIVERY_REGION_NOT_SUPPORTED',
      ].includes(error.code)) ||
      (error.status === 409 &&
        [
          'TERMS_VERSION_CONFLICT',
          'INVENTORY_NOT_AVAILABLE',
          'PACKAGE_VERSION_CONFLICT',
        ].includes(error.code)) ||
      (error.status === 503 &&
        ['CHECKOUT_NOT_READY', 'BUSINESS_CONFIGURATION_REQUIRED'].includes(
          error.code,
        )))
  );
}
export function checkoutFailure(error: unknown) {
  if (error instanceof CheckoutError) {
    if (error.code === 'TERMS_VERSION_CONFLICT')
      return 'Ketentuan berubah. Muat ulang ketentuan dan periksa biaya, lalu berikan persetujuan kembali.';
    if (error.code === 'PACKAGE_VERSION_CONFLICT')
      return 'Paket berubah atau ditarik. Pilih paket yang tersedia dan periksa kembali biaya.';
    if (error.code === 'INVENTORY_NOT_AVAILABLE')
      return 'Unit untuk pilihan ini tidak lagi tersedia. Sesuaikan tanggal atau jumlah, lalu periksa kembali.';
    if (error.code === 'CHECKOUT_NOT_READY')
      return 'Pemesanan belum dibuka. Data Anda tetap di formulir; belum ada booking atau pembayaran yang dibuat.';
    if (error.status === 503)
      return 'Ketentuan atau layanan pemesanan belum tersedia. Silakan coba lagi nanti.';
    if (error.status === 400)
      return 'Periksa tanggal, data pemesan dan pilihan pengiriman Anda.';
    if (error.status === 429)
      return 'Terlalu banyak percobaan. Tunggu sebelum mencoba kembali.';
  }
  return 'Hasil pengiriman belum dapat dipastikan. Coba ulang permintaan yang sama; jangan membuat pesanan baru.';
}
