import { createAdminTransport, record } from './admin';
import {
  reservationId,
  reservationStates,
  type ReservationState,
} from './reservation-admin';

export const cashFields = {
  rental_received: 'Penerimaan sewa terverifikasi',
  rental_refunded: 'Refund sewa terverifikasi',
  net_rental_cash: 'Penerimaan sewa bersih',
  damage_received: 'Penerimaan pembayaran kerusakan',
  expenses: 'Pengeluaran operasional',
  review_received: 'Penerimaan perlu ditinjau',
  review_refunded: 'Refund dana perlu ditinjau',
  deposit_collected: 'Deposit diterima',
  deposit_used: 'Deposit digunakan',
  deposit_refunded: 'Deposit dikembalikan',
} as const;
export const balanceFields = {
  rental_outstanding: 'Sisa tagihan sewa',
  damage_outstanding: 'Sisa tagihan kerusakan',
  deposit_held: 'Deposit masih dipegang',
  unresolved_received_funds: 'Dana belum selesai ditinjau',
  pending_attempts: 'Percobaan pembayaran tertunda',
  review_attempts: 'Percobaan pembayaran perlu ditinjau',
} as const;
const cashKeys = Object.keys(cashFields) as (keyof typeof cashFields)[];
const balanceKeys = Object.keys(
  balanceFields,
) as (keyof typeof balanceFields)[];
function decimal(value: unknown, signed = false) {
  if (
    typeof value !== 'string' ||
    value.length > 41 ||
    !(signed ? /^(0|-?[1-9]\d*)$/ : /^(0|[1-9]\d*)$/).test(value)
  )
    throw new TypeError('Invalid report nominal');
  return value;
}
function readTotals<K extends string>(value: unknown, keys: readonly K[]) {
  const r = record(value);
  return Object.fromEntries(
    keys.map((key) => [
      key,
      decimal(
        r[key],
        key === 'net_rental_cash' || key === 'operational_cash_surplus',
      ),
    ]),
  ) as Record<K, string>;
}
export function createReportsClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  return {
    async summary(start: string, end: string, signal: AbortSignal) {
      const params = new URLSearchParams({ start, end });
      const d = record(
          (
            await request(`/api/admin/reports/cash-summary?${params}`, {
              signal,
            })
          ).data,
        ),
        p = record(d.period);
      if (
        d.currency !== 'IDR' ||
        p.start !== start ||
        p.end !== end ||
        p.timezone !== 'Asia/Jakarta'
      )
        throw new TypeError('Invalid report scope');
      return {
        cash: readTotals(d.cash, [...cashKeys, 'operational_cash_surplus']),
        current: readTotals(d.current, balanceKeys),
      };
    },
    async outstanding(after: string | null, signal: AbortSignal) {
      const params = new URLSearchParams();
      if (after) params.set('after', after);
      const d = record(
          (
            await request(`/api/admin/reports/outstanding?${params}`, {
              signal,
            })
          ).data,
        ),
        next = d.next_cursor;
      if (
        d.currency !== 'IDR' ||
        !Array.isArray(d.items) ||
        d.items.length > 25 ||
        (next !== null &&
          (typeof next !== 'string' ||
            !/^[A-Za-z0-9_-]{1,1000}$/.test(next) ||
            d.items.length !== 25))
      )
        throw new TypeError('Invalid outstanding page');
      const items = d.items.map((value) => {
        const r = record(value),
          status = r.status as ReservationState;
        if (
          typeof r.code !== 'string' ||
          !/^[a-zA-Z0-9_-]{1,64}$/.test(r.code) ||
          !reservationStates.includes(status)
        )
          throw new TypeError('Invalid outstanding row');
        return {
          id: reservationId(r.id),
          code: r.code,
          status,
          balances: readTotals(r, balanceKeys),
        };
      });
      if (new Set(items.map((row) => row.id)).size !== items.length)
        throw new TypeError('Duplicate reservation');
      return { items, next };
    },
  };
}
