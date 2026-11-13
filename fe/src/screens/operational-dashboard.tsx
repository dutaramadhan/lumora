'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import { Button, Feedback } from '../components/ui/controls';
import {
  dateText,
  moneyText,
  timeText,
} from '../components/admin/reservation-display';
import { createAdminTransport, record } from '../lib/api/admin';
import { reservationId } from '../lib/api/reservation-admin';

const request = createAdminTransport();
const count = (value: unknown) => {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,39})$/.test(value))
    throw new TypeError('Invalid dashboard count');
  return value;
};
function date(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new TypeError('Invalid dashboard date');
  return value;
}
function section<T>(decode: () => T) {
  try {
    return decode();
  } catch {
    return null;
  }
}
const tasks = [
  {
    key: 'handoffs',
    title: 'Serah terima hari ini',
    basis: 'OPERATIVE_START_DATE',
    route: '/admin/deliveries',
  },
  {
    key: 'deliveries',
    title: 'Pengiriman hari ini',
    basis: 'AGREED_PREFERRED_TIME',
    route: '/admin/deliveries',
  },
  {
    key: 'returns',
    title: 'Jadwal kembali hari ini',
    basis: 'EXCLUSIVE_END_DATE_BOUNDARY',
    route: '/admin/returns',
  },
] as const;
const metricFields = [
  ['on_rent_units', 'Unit sedang disewa', '/admin/inventory'],
  ['future_bookings', 'Reservasi mendatang', '/admin/reservations'],
  [
    'awaiting_payment_bookings',
    'Reservasi menunggu pembayaran',
    '/admin/reservations',
  ],
  [
    'pending_payment_attempts',
    'Percobaan pembayaran tertunda',
    '/admin/payments',
  ],
  ['overdue_units', 'Unit terlambat kembali', '/admin/returns'],
] as const;
const card =
  'min-w-0 rounded-card border border-solid border-border bg-surface p-5 wrap-anywhere';
const formattedCount = (v: string) =>
  new Intl.NumberFormat('id-ID').format(BigInt(v));

function decodeDashboard(value: unknown) {
  const d = record(record(value).data);
  if (d.timezone !== 'Asia/Jakarta')
    throw new TypeError('Invalid dashboard timezone');
  const day = date(d.business_date);
  const availability = section(() => {
    const a = record(d.available_today);
    if (a.is_provisional !== true)
      throw new TypeError('Invalid availability basis');
    if (
      a.available === false &&
      a.quantity === null &&
      a.reason === 'BUSINESS_CONFIGURATION_REQUIRED'
    )
      return { quantity: null };
    if (
      a.available !== true ||
      a.reason !== null ||
      typeof a.quantity !== 'number' ||
      !Number.isSafeInteger(a.quantity) ||
      a.quantity < 0
    )
      throw new TypeError('Invalid availability');
    return { quantity: a.quantity };
  });
  const metrics = metricFields.map(([field, label, href]) => ({
    field,
    label,
    href,
    value: section(() => count(d[field])),
  }));
  const cash = section(() => {
    const c = record(d.monthly_cash);
    if (c.currency !== 'IDR' || c.excludes_deposits !== true)
      throw new TypeError('Invalid cash basis');
    const start = date(c.start),
      end = date(c.end);
    if (day < start || day >= end) throw new TypeError('Invalid cash period');
    const received = count(c.rental_receipts),
      refunds = count(c.rental_refunds);
    const net = String(BigInt(received) - BigInt(refunds));
    if (net !== c.net_rental_cash) throw new TypeError('Invalid net cash');
    return {
      start,
      received,
      refunds,
      net,
      review: count(c.review_received),
      reviewRefunds: count(c.review_refunds),
    };
  });
  const daily = tasks.map((task) => ({
    ...task,
    data: section(() => {
      const t = record(record(d.today_tasks)[task.key]);
      const total = count(t.total_count);
      if (
        t.is_schedule !== true ||
        t.basis !== task.basis ||
        !Array.isArray(t.items) ||
        t.items.length > 25 ||
        BigInt(total) < BigInt(t.items.length) ||
        (t.items.length === 0 && total !== '0')
      )
        throw new TypeError('Invalid task list');
      const items = t.items.map((value) => {
        const r = record(value);
        const label = (v: unknown) => {
          if (typeof v !== 'string' || !v.trim() || v.length > 150)
            throw new TypeError('Invalid task label');
          return v;
        };
        const at = r.preferred_time;
        if (
          at !== null &&
          (typeof at !== 'string' ||
            !at.endsWith('Z') ||
            !Number.isFinite(Date.parse(at)))
        )
          throw new TypeError('Invalid appointment');
        if (r.fulfillment !== 'PICKUP' && r.fulfillment !== 'DELIVERY')
          throw new TypeError('Invalid method');
        return {
          id: reservationId(r.reservation_id),
          unit: reservationId(r.unit_id),
          code: label(r.booking_code),
          unitCode: label(r.unit_code),
          method: r.fulfillment,
          at,
        };
      });
      if (new Set(items.map((r) => r.id + '/' + r.unit)).size !== items.length)
        throw new TypeError('Duplicate task');
      return { total, items };
    }),
  }));
  return { day, availability, metrics, cash, daily };
}

function Dashboard({ disabled }: { disabled: boolean }) {
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{
    revision: number;
    data: ReturnType<typeof decodeDashboard> | null;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request('/api/admin/dashboard', { signal: controller.signal })
      .then(decodeDashboard)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ revision, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ revision, data: null });
      });
    return () => controller.abort();
  }, [revision]);
  if (result?.revision !== revision)
    return <Feedback kind="loading">Memuat ringkasan operasional…</Feedback>;
  const reload = (
    <Button
      variant="secondary"
      disabled={disabled}
      onClick={() => refresh((n) => n + 1)}
    >
      Muat ulang dashboard
    </Button>
  );
  const d = result.data;
  if (!d)
    return (
      <>
        <Feedback kind="error">Dashboard belum dapat dimuat.</Feedback>
        {reload}
      </>
    );
  const failed =
    !d.availability ||
    !d.cash ||
    d.metrics.some((m) => m.value === null) ||
    d.daily.some((t) => !t.data);
  return (
    <>
      <div className="my-5 flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 font-semibold">{dateText(d.day)} · WIB</p>
        {reload}
      </div>
      {failed && (
        <Feedback kind="error">
          Sebagian data dashboard belum dapat ditampilkan. Muat ulang untuk
          mencoba lagi.
        </Feedback>
      )}
      <section
        aria-label="Ringkasan operasional"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
      >
        <article className={card}>
          <h2 className="mt-0 text-lg">
            <Link href="/admin/calendar">Unit tersedia hari ini</Link>
          </h2>
          {d.availability?.quantity != null ? (
            <>
              <p className="my-2 text-3xl font-semibold">
                {d.availability.quantity}
              </p>
              <p>Perkiraan jadwal hari ini.</p>
            </>
          ) : (
            <p>
              {d.availability
                ? 'Menunggu kebijakan jadwal.'
                : 'Data belum tersedia.'}
            </p>
          )}
        </article>
        {d.metrics.map((m) => (
          <article key={m.field} className={card}>
            <h2 className="mt-0 text-lg">
              <Link href={m.href}>{m.label}</Link>
            </h2>
            <p className="my-2 text-3xl font-semibold">
              {m.value === null ? '—' : formattedCount(m.value)}
            </p>
          </article>
        ))}
      </section>
      <section
        aria-label="Jadwal harian"
        className="my-6 grid gap-4 xl:grid-cols-3"
      >
        {d.daily.map((t) => (
          <article key={t.key} className={card}>
            <h2 className="mt-0 text-lg">{t.title}</h2>
            {t.key === 'returns' && (
              <p>Berdasarkan tanggal akhir periode sewa.</p>
            )}
            {!t.data ? (
              <p>Jadwal belum dapat ditampilkan.</p>
            ) : t.data.items.length === 0 ? (
              <p>Tidak ada tugas terjadwal.</p>
            ) : (
              <>
                <p>{formattedCount(t.data.total)} unit terjadwal</p>
                <ul className="grid gap-3 p-0 [list-style:none]">
                  {t.data.items.map((r) => (
                    <li
                      key={r.id + '/' + r.unit}
                      className="border-t [border-top-style:solid] border-border pt-3"
                    >
                      <Link href={`${t.route}/${r.id}`}>
                        {r.code} · {r.unitCode}
                      </Link>
                      <p className="my-1">
                        {r.method === 'PICKUP' ? 'Pickup' : 'Diantar'}
                        {t.key !== 'returns' && r.at
                          ? ' · ' + timeText(r.at)
                          : ''}
                      </p>
                    </li>
                  ))}
                </ul>
                {BigInt(t.data.total) > BigInt(t.data.items.length) && (
                  <p>
                    Menampilkan {t.data.items.length} unit. Buka daftar untuk
                    melihat lainnya.
                  </p>
                )}
              </>
            )}
            <Link href={t.route}>
              {t.key === 'returns'
                ? 'Buka daftar pengembalian'
                : 'Buka daftar pengiriman dan pickup'}
            </Link>
          </article>
        ))}
      </section>
      <section className={card} aria-label="Penerimaan sewa dan perhatian">
        <h2 className="mt-0">Penerimaan sewa dan perhatian</h2>
        {d.cash ? (
          <>
            <p>Bulan berjalan sejak {dateText(d.cash.start)} · WIB</p>
            <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {(
                [
                  ['Penerimaan sewa terverifikasi', d.cash.received],
                  ['Refund sewa terverifikasi', d.cash.refunds],
                  ['Penerimaan sewa bersih', d.cash.net],
                  ['Dana masuk perlu review', d.cash.review],
                  ['Refund atas dana perlu review', d.cash.reviewRefunds],
                ] as const
              ).map(([label, amount]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd className="m-0 font-semibold">{moneyText(amount)}</dd>
                </div>
              ))}
            </dl>
            <p>
              Pembayaran tertunda dan deposit dicatat terpisah dari penerimaan
              sewa.
            </p>
          </>
        ) : (
          <p>Ringkasan penerimaan belum dapat ditampilkan.</p>
        )}
        <Link href="/admin/payments">Buka pembayaran dan review</Link>
      </section>
    </>
  );
}

export function OperationalDashboard() {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return <Dashboard key={state.generation} disabled={state.validating} />;
}
