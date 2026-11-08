import { ApiError } from './client';

export interface PaymentSession {
  id: string;
  url: string;
}
export class PaymentError extends ApiError {
  constructor(
    status: number,
    readonly code: string,
  ) {
    super(status);
  }
}
export function decodePaymentSession(value: unknown): PaymentSession {
  if (!value || typeof value !== 'object')
    throw new TypeError('Invalid payment');
  const p = value as Record<string, unknown>,
    pattern = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (
    p.integration_status !== 'READY' ||
    p.status !== 'PENDING' ||
    typeof p.payment_id !== 'string' ||
    !pattern.test(p.payment_id) ||
    typeof p.snap_token !== 'string' ||
    !pattern.test(p.snap_token) ||
    typeof p.redirect_url !== 'string'
  )
    throw new TypeError('Invalid payment session');
  const url = new URL(p.redirect_url);
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'app.sandbox.midtrans.com' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/snap\/v[234]\/(redirection|vtweb)\/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
      url.pathname,
    )
  )
    throw new TypeError('Unsafe payment URL');
  // Browser needs only the validated capability URL, never a raw provider body.
  return { id: p.payment_id, url: url.href };
}
export async function createFinalPayment(
  id: string,
  csrf: string,
  key: string,
  fetcher: typeof fetch = fetch,
) {
  if (
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
    !/^[a-f0-9]{64}$/.test(csrf) ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key)
  )
    throw new TypeError('Invalid payment context');
  const response = await fetcher(`/api/payments/${id}/final`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf,
      'Idempotency-Key': key,
    },
    body: '{}',
    signal: AbortSignal.timeout(15000),
  });
  const value = (await response.json()) as {
    data?: unknown;
    error?: { code?: unknown };
  };
  if (!response.ok)
    throw new PaymentError(
      response.status,
      typeof value.error?.code === 'string' ? value.error.code : '',
    );
  return decodePaymentSession(value.data);
}
export function paymentFailure(error: unknown) {
  if (error instanceof PaymentError) {
    if (error.status === 401 || error.status === 403 || error.status === 404)
      return 'Akses pembayaran berakhir atau ditolak. Verifikasi kembali booking sebelum melanjutkan.';
    if (error.code === 'FINAL_PAYMENT_NOT_READY')
      return 'Pelunasan online belum dibuka. Periksa kembali status booking; jangan membuat pesanan baru.';
    if (error.code === 'NO_BALANCE_DUE')
      return 'Tidak ada sisa tagihan yang dapat dibayar. Perbarui status booking.';
    if (
      [
        'PAYMENT_BALANCE_CHANGED',
        'PAYMENT_ATTEMPT_CLOSED',
        'PAYMENT_RECONCILIATION_REQUIRED',
        'PAYMENT_REVIEW_REQUIRED',
      ].includes(error.code)
    )
      return 'Pembayaran memerlukan pemeriksaan ulang. Perbarui status; jangan membuat pembayaran pengganti.';
  }
  return 'Hasil permintaan pembayaran belum dapat dipastikan. Periksa koneksi dan ulangi permintaan yang sama; jangan membuat pembayaran baru.';
}
