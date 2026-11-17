'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import { Button, Feedback } from '../components/ui/controls';
import {
  dateText,
  moneyText,
  timeText,
  todayJakarta,
  ReservationStatus,
  reservationLabels,
} from '../components/admin/reservation-display';
import { createAdminTransport, record } from '../lib/api/admin';
import {
  reservationId,
  type ReservationState,
} from '../lib/api/reservation-admin';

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
    title: 'Serah terima',
    basis: 'OPERATIVE_START_DATE',
    route: '/admin/deliveries',
  },
  {
    key: 'deliveries',
    title: 'Pengiriman',
    basis: 'AGREED_PREFERRED_TIME',
    route: '/admin/deliveries',
  },
  {
    key: 'returns',
    title: 'Rencana kembali',
    basis: 'EXCLUSIVE_END_DATE_BOUNDARY',
    route: '/admin/returns',
  },
] as const;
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
  const metrics = {
    onRent: section(() => count(d.on_rent_units)),
    upcoming: section(() => count(d.future_bookings)),
    awaiting: section(() => count(d.awaiting_payment_bookings)),
    pending: section(() => count(d.pending_payment_attempts)),
    overdue: section(() => count(d.overdue_units)),
  };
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
        const status = r.status;
        if (
          typeof status !== 'string' ||
          !Object.hasOwn(reservationLabels, status)
        )
          throw new TypeError('Invalid reservation status');
        return {
          status: status as ReservationState,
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

type DashboardData = ReturnType<typeof decodeDashboard>;
const panel =
  'min-w-0 rounded-card border border-solid border-border bg-surface';
const panelHeader =
  'flex flex-wrap items-center justify-between gap-2 border-b [border-bottom-style:solid] border-border px-4 py-3.5 sm:px-5';
const panelTitle = 'm-0 text-base font-bold';
const panelLink =
  'inline-flex min-h-9 items-center text-sm font-semibold underline-offset-4';

function DashboardMetric({
  label,
  value,
  href,
  symbol,
  urgent = false,
}: {
  label: string;
  value: string | null;
  href: string;
  symbol: string;
  urgent?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`${panel} block p-3.5 no-underline text-text hover:border-control-border sm:p-4`}
    >
      <div className="flex items-start justify-between gap-2 text-text-muted">
        <span className="text-xs font-semibold sm:text-sm">{label}</span>
        <span
          aria-hidden="true"
          className={`grid size-6 shrink-0 place-items-center rounded-control text-sm ${urgent ? 'bg-danger/8 text-danger' : 'bg-surface-soft text-primary'}`}
        >
          {symbol}
        </span>
      </div>
      <p
        className={`m-0 mt-2 text-xl leading-tight font-bold tabular-nums sm:text-[1.55rem] ${urgent ? 'text-danger' : ''}`}
      >
        {value ?? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Data belum tersedia</span>
          </>
        )}
      </p>
    </Link>
  );
}

function AttentionPanel({
  metrics,
  cash,
}: Pick<DashboardData, 'metrics' | 'cash'>) {
  const actions = [
    {
      label: 'Unit terlambat kembali',
      value: metrics.overdue,
      suffix: ' unit',
      href: '/admin/returns',
      badge: 'Terlambat',
      tone: 'text-danger bg-danger/8',
    },
    {
      label: 'Dana masuk perlu review',
      value: cash?.review ?? null,
      suffix: '',
      href: '/admin/payments',
      badge: 'Perlu review',
      tone: 'text-warning bg-warning/8',
    },
    {
      label: 'Reservasi menunggu pembayaran',
      value: metrics.awaiting,
      suffix: ' reservasi',
      href: '/admin/reservations',
      badge: 'Menunggu',
      tone: 'text-info bg-info/8',
    },
    {
      label: 'Percobaan pembayaran tertunda',
      value: metrics.pending,
      suffix: ' percobaan',
      href: '/admin/payments',
      badge: 'Tertunda',
      tone: 'text-info bg-info/8',
    },
  ];
  const visible = actions.flatMap((row) =>
    row.value === null || row.value === '0'
      ? []
      : [{ ...row, value: row.value }],
  );
  const incomplete = actions.some(({ value }) => value === null);
  return (
    <section className={panel} aria-labelledby="dashboard-attention">
      <div className={panelHeader}>
        <h2 className={panelTitle} id="dashboard-attention">
          Perlu perhatian
        </h2>
      </div>
      {visible.length > 0 && (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {visible.map(({ label, value, suffix, href, badge, tone }) => (
            <li key={label} className="grid gap-1 px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                <Link href={href} className="font-semibold underline-offset-4">
                  {label}
                </Link>
                <span className="text-sm font-bold tabular-nums">
                  {suffix ? formattedCount(value) + suffix : moneyText(value)}
                </span>
              </div>
              <span
                className={`w-fit rounded-control px-2 py-0.5 text-xs font-semibold ${tone}`}
              >
                {badge}
              </span>
            </li>
          ))}
        </ul>
      )}
      {incomplete ? (
        <p className="m-0 px-4 py-3 text-sm text-text-muted sm:px-5">
          Sebagian data perhatian belum tersedia.
        </p>
      ) : (
        visible.length === 0 && (
          <p className="m-0 flex items-center gap-2 px-4 py-4 text-sm text-success sm:px-5">
            <span aria-hidden="true">✓</span> Tidak ada tindakan tertunda.
          </p>
        )
      )}
    </section>
  );
}

function OperationsSchedule({
  daily,
  availability,
}: Pick<DashboardData, 'daily' | 'availability'>) {
  const incomplete = daily.some(({ data }) => !data);
  const populated = daily.filter(({ data }) => data && data.items.length > 0);
  return (
    <section className={panel} aria-labelledby="dashboard-schedule">
      <div className={panelHeader}>
        <h2 className={panelTitle} id="dashboard-schedule">
          Jadwal hari ini
        </h2>
        <Link className={panelLink} href="/admin/calendar">
          Buka kalender
        </Link>
      </div>
      {populated.length === 0 && !incomplete && (
        <p className="m-0 px-4 py-4 text-sm text-text-muted sm:px-5">
          Tidak ada jadwal hari ini.
        </p>
      )}
      {incomplete && (
        <p className="m-0 px-4 py-3 text-sm text-text-muted sm:px-5">
          Sebagian jadwal belum dapat ditampilkan.
        </p>
      )}
      {populated.length > 0 && (
        <div className="max-h-112 overflow-y-auto divide-y divide-border">
          {populated.map(
            ({ key, title, route, data }) =>
              data && (
                <div key={key} className="px-4 py-2.5 sm:px-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="m-0 text-sm font-bold">{title}</h3>
                    <span className="text-xs text-text-muted tabular-nums">
                      {formattedCount(data.total)} unit
                    </span>
                  </div>
                  <ul className="m-0 mt-2 list-none divide-y divide-border p-0">
                    {data.items.map((item) => (
                      <li
                        key={item.id + '/' + item.unit}
                        className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2"
                      >
                        <div className="min-w-0">
                          <Link
                            href={`${route}/${item.id}`}
                            className="text-sm font-semibold underline-offset-4"
                          >
                            {item.code} · {item.unitCode}
                          </Link>
                          <p className="m-0 text-xs text-text-muted">
                            {item.method === 'PICKUP' ? 'Pickup' : 'Diantar'}
                            {key === 'deliveries' && item.at && (
                              <>
                                {' '}
                                ·{' '}
                                <time dateTime={item.at}>
                                  {timeText(item.at)}
                                </time>
                              </>
                            )}
                          </p>
                        </div>
                        <ReservationStatus status={item.status} />
                      </li>
                    ))}
                  </ul>
                  {BigInt(data.total) > BigInt(data.items.length) && (
                    <Link href={route} className={panelLink}>
                      Lihat semua {title.toLowerCase()}
                    </Link>
                  )}
                </div>
              ),
          )}
        </div>
      )}
      <div className="border-t [border-top-style:solid] border-border px-4 py-2 text-xs text-text-muted sm:px-5">
        {availability?.quantity != null ? (
          <>
            Perkiraan stok hari ini{' '}
            <strong>
              {formattedCount(String(availability.quantity))} unit
            </strong>
          </>
        ) : availability ? (
          'Stok hari ini menunggu kebijakan jadwal.'
        ) : (
          'Data stok hari ini belum tersedia.'
        )}
      </div>
    </section>
  );
}

function FinancialSummary({ cash }: { cash: DashboardData['cash'] }) {
  return (
    <section className={panel} aria-labelledby="dashboard-finance">
      <div className={panelHeader}>
        <div>
          <h2 className={panelTitle} id="dashboard-finance">
            Ringkasan keuangan
          </h2>
          {cash && (
            <p className="m-0 mt-1 text-xs text-text-muted">
              Bulan berjalan sejak {dateText(cash.start)} · WIB
            </p>
          )}
        </div>
        <Link className={panelLink} href="/admin/payments">
          Buka pembayaran
        </Link>
      </div>
      {cash ? (
        <div className="grid gap-5 px-4 py-4 sm:grid-cols-[1fr_1.6fr] sm:px-5">
          <div>
            <p className="m-0 text-sm font-semibold text-text-muted">
              Penerimaan sewa bersih
            </p>
            <p className="m-0 mt-1 text-xl leading-tight font-bold tabular-nums">
              {moneyText(cash.net)}
            </p>
            <p className="m-0 mt-2 text-xs text-text-muted">
              Penerimaan dan refund terverifikasi. Deposit dicatat terpisah.
            </p>
          </div>
          <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-4 text-sm">
            {(
              [
                ['Penerimaan sewa terverifikasi', cash.received],
                ['Refund sewa terverifikasi', cash.refunds],
                ['Dana masuk perlu review', cash.review],
                ['Refund dana perlu review', cash.reviewRefunds],
              ] as const
            ).map(([label, amount]) => (
              <div key={label}>
                <dt className="text-xs text-text-muted">{label}</dt>
                <dd className="m-0 mt-1 font-bold tabular-nums">
                  {moneyText(amount)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <p className="m-0 px-4 py-4 text-sm text-text-muted sm:px-5">
          Ringkasan penerimaan belum dapat ditampilkan.
        </p>
      )}
    </section>
  );
}

function Dashboard({ disabled }: { disabled: boolean }) {
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{
    revision: number;
    data: DashboardData | null;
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
  const loading = result?.revision !== revision;
  const d = result?.data;
  const displayCount = (value: string | null) =>
    value === null ? null : formattedCount(value);
  return (
    <div className="grid gap-4 sm:gap-5" aria-busy={loading}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0">Dashboard</h1>
          <p className="m-0 mt-1 text-sm text-text-muted">
            {d ? (
              <time dateTime={d.day}>{dateText(d.day)} · WIB</time>
            ) : (
              dateText(todayJakarta()) + ' · WIB'
            )}
          </p>
        </div>
        <Button
          variant="secondary"
          disabled={disabled}
          pending={loading}
          pendingLabel="Memuat…"
          aria-label="Muat ulang dashboard"
          onClick={() => refresh((n) => n + 1)}
        >
          Muat ulang
        </Button>
      </div>
      {loading && (
        <p role="status" className="sr-only">
          Memuat ringkasan operasional…
        </p>
      )}
      {!loading && !d && (
        <Feedback kind="error">Dashboard belum dapat dimuat.</Feedback>
      )}
      {d && (
        <>
          <section
            aria-label="Ringkasan operasional"
            className="grid grid-cols-2 gap-3 min-[74rem]:grid-cols-4"
          >
            <DashboardMetric
              label="Reservasi mendatang"
              value={displayCount(d.metrics.upcoming)}
              href="/admin/reservations"
              symbol="▤"
            />
            <DashboardMetric
              label="Unit terlambat kembali"
              value={displayCount(d.metrics.overdue)}
              href="/admin/returns"
              symbol="!"
              urgent={d.metrics.overdue !== null && d.metrics.overdue !== '0'}
            />
            <DashboardMetric
              label="Unit sedang disewa"
              value={displayCount(d.metrics.onRent)}
              href="/admin/inventory"
              symbol="▣"
            />
            <DashboardMetric
              label="Sewa bersih bulan ini"
              value={d.cash ? moneyText(d.cash.net) : null}
              href="/admin/payments"
              symbol="↗"
            />
          </section>
          <div className="grid items-start gap-4 sm:gap-5 min-[74rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.22fr)]">
            <AttentionPanel metrics={d.metrics} cash={d.cash} />
            <OperationsSchedule daily={d.daily} availability={d.availability} />
          </div>
          <FinancialSummary cash={d.cash} />
        </>
      )}
    </div>
  );
}

export function OperationalDashboard() {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return <Dashboard key={state.generation} disabled={state.validating} />;
}
