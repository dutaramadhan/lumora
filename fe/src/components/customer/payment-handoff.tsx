'use client';

import { useEffect, useState } from 'react';
import type { PaymentSession } from '../../lib/api/payments';

export function HoldCountdown({
  deadline,
  serverTime,
  receivedAt,
}: {
  deadline: string;
  serverTime: string;
  receivedAt: number;
}) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const update = () => setElapsed(Math.max(0, Date.now() - receivedAt));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [receivedAt]);
  const remaining = Math.max(
    0,
    Math.floor(
      (Date.parse(deadline) - Date.parse(serverTime) - elapsed) / 1000,
    ),
  );
  return (
    <p className="text-sm text-text-muted">
      {remaining > 0
        ? `Sisa waktu hold: ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`
        : 'Batas waktu hold telah lewat. Perbarui status untuk mengetahui hasil verifikasi server.'}
    </p>
  );
}
export function PaymentHandoff({
  session,
  label = 'Buka pembayaran Midtrans',
}: {
  session: PaymentSession;
  label?: string;
}) {
  return (
    <div className="my-5 rounded-control border border-solid border-border bg-surface-soft p-4">
      <a
        href={session.url}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        className="inline-flex min-h-11 items-center rounded-control bg-primary px-5 py-3 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-4"
      >
        {label} <span className="ml-2 text-xs">↗ tab baru</span>
      </a>
      <p className="mb-0 text-xs leading-relaxed text-text-muted">
        Simpan kode booking sebelum melanjutkan. Setelah selesai atau koneksi
        terputus, kembali dan perbarui status booking. Hasil pembayaran
        ditetapkan setelah verifikasi server, bukan dari halaman Midtrans. Jika
        tab tertutup, verifikasi lagi dengan kode booking dan WhatsApp.
      </p>
    </div>
  );
}
