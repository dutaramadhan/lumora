import type { ReactNode } from 'react';
import type { Booking } from '../../lib/api/booking';
import { rupiah } from '../../lib/api/public-catalog';
import { HoldCountdown } from './payment-handoff';

const states = {
  UNPAID: 'Belum dibayar',
  PARTIALLY_PAID: 'Dibayar sebagian',
  PAID: 'Lunas',
  OVERPAID: 'Kelebihan pembayaran',
};
const attempts = {
  PENDING: 'Menunggu verifikasi',
  PAID: 'Diterima dan terverifikasi',
  FAILED: 'Gagal',
  EXPIRED: 'Kedaluwarsa',
  CANCELLED: 'Dibatalkan',
  PAID_NEEDS_REVIEW: 'Dana perlu ditinjau',
};
export function BookingPayments({
  booking,
  children,
}: {
  booking: Booking;
  children: ReactNode;
}) {
  const p = booking.payments;
  if (!p) return null;
  const review =
    BigInt(p.review_attempts) > 0n || BigInt(p.unresolved_received_funds) > 0n;
  return (
    <>
      <h2 className="mt-0 text-2xl">Pembayaran & jaminan</h2>
      <p
        className={`rounded-control p-3 text-sm font-semibold ${review ? 'bg-surface-soft text-warning' : 'bg-surface-soft text-primary'}`}
        role="status"
      >
        {review ? 'Dana memerlukan peninjauan Admin' : states[p.state]}
      </p>
      {review && (
        <p className="text-sm leading-relaxed">
          Dana yang perlu ditinjau belum menjadi kredit sewa. Jangan membayar
          ulang atau membuat booking pengganti. Status reservasi dan pembayaran
          diproses terpisah.
        </p>
      )}
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 text-sm [&_dd]:m-0 [&_dd]:text-right">
        {(
          [
            ['Total sewa perjanjian', booking.agreement.rental],
            ['DP perjanjian', booking.agreement.dp],
            ['Pembayaran bersih terverifikasi', p.net_paid],
            ['Refund terverifikasi', p.verified_refunds],
            ['Sisa tagihan', p.outstanding],
            ['Dana perlu ditinjau', p.unresolved_received_funds],
            ['Kelebihan pembayaran', p.overpaid],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd className="break-all">{rupiah(value)}</dd>
          </div>
        ))}
      </dl>
      {booking.status === 'AWAITING_PAYMENT' && booking.holdExpires && (
        <HoldCountdown
          deadline={booking.holdExpires}
          serverTime={booking.serverTime}
          receivedAt={booking.receivedAt}
        />
      )}
      <h3 className="mt-7 text-lg">Percobaan pembayaran terakhir</h3>
      {p.attempts.length === 0 ? (
        <p className="text-sm text-text-muted">
          Belum ada pembayaran yang tercatat.
        </p>
      ) : (
        <ul className="list-none space-y-3 p-0">
          {p.attempts.map((a) => (
            <li
              key={a.id}
              className="rounded-control border border-solid border-border p-3 text-sm"
            >
              <div className="flex flex-wrap justify-between gap-2">
                <span>
                  {a.kind === 'FINAL'
                    ? 'Pelunasan'
                    : a.kind === 'DP'
                      ? 'DP'
                      : 'Pembayaran penuh'}
                </span>
                <strong>{rupiah(a.amount)}</strong>
              </div>
              <p className="mb-0 text-text-muted">{attempts[a.status]}</p>
              {a.expires_at && a.kind === 'FINAL' && (
                <p className="mb-0 text-xs text-text-muted">
                  Batas percobaan:{' '}
                  {new Intl.DateTimeFormat('id-ID', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: 'Asia/Jakarta',
                  }).format(new Date(a.expires_at))}{' '}
                  WIB
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {BigInt(p.pending_attempts) > 0n && (
        <p className="text-sm text-text-muted">
          Masih ada pembayaran yang menunggu verifikasi. Perbarui status setelah
          kembali dari Midtrans; jangan membuat pembayaran pengganti.
        </p>
      )}
      {children}
      <div className="mt-7 border-x-0 border-b-0 border-t border-solid border-border pt-4 text-sm">
        <h3 className="text-lg">Jaminan manual, terpisah</h3>
        <p>
          Perkiraan perjanjian: {rupiah(booking.agreement.deposit)}. Penerimaan,
          penggunaan dan pengembalian jaminan belum tersedia di halaman ini;
          perkiraan bukan bukti jaminan diterima.
        </p>
      </div>
    </>
  );
}
