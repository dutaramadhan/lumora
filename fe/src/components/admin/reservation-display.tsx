import { StatusBadge, type Tone } from '../ui/controls';
import type { ReservationState } from '../../lib/api/reservation-admin';

export const reservationLabels: Record<ReservationState, string> = {
  AWAITING_PAYMENT: 'Menunggu pembayaran',
  CONFIRMED: 'Dikonfirmasi',
  PREPARING: 'Disiapkan',
  READY: 'Siap diserahkan',
  ON_RENT: 'Sedang disewa',
  RETURNED: 'Dikembalikan',
  COMPLETED: 'Selesai',
  EXPIRED: 'Kedaluwarsa',
  CANCELLED: 'Dibatalkan',
};
export const paymentLabels = {
  UNPAID: 'Belum dibayar',
  PARTIALLY_PAID: 'Dibayar sebagian',
  PAID: 'Lunas',
  OVERPAID: 'Lebih bayar',
};
export function ReservationStatus({ status }: { status: ReservationState }) {
  const tone: Tone =
    status === 'AWAITING_PAYMENT'
      ? 'warning'
      : ['CONFIRMED', 'COMPLETED'].includes(status)
        ? 'success'
        : ['CANCELLED', 'EXPIRED'].includes(status)
          ? 'neutral'
          : 'info';
  return <StatusBadge tone={tone}>{reservationLabels[status]}</StatusBadge>;
}
export function moneyText(value: string) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(BigInt(value));
}
export function dateText(value: string) {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(value + 'T00:00:00Z'));
}
export function lastUsage(end: string) {
  return new Date(Date.parse(end + 'T00:00:00Z') - 86400000)
    .toISOString()
    .slice(0, 10);
}
export function periodText(start: string, end: string) {
  const last = lastUsage(end);
  return dateText(start) + (last === start ? '' : ' – ' + dateText(last));
}
export function timeText(
  value: string | null,
  timeStyle: 'short' | 'medium' = 'short',
) {
  return value
    ? new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle,
        timeZone: 'Asia/Jakarta',
      }).format(new Date(value)) + ' WIB'
    : 'Belum tercatat';
}
export function todayJakarta() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
