'use client';

import { AdminRefreshButton } from '../components/admin/admin-icon';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import {
  Button,
  Feedback,
  SelectField,
  StatusBadge,
  TextField,
} from '../components/ui/controls';
import {
  periodText,
  reservationLabels,
  todayJakarta,
} from '../components/admin/reservation-display';
import {
  createReservationAdminClient,
  reservationFailure,
  type CalendarEntry,
  type UnitCalendar,
  type ReservationState,
} from '../lib/api/reservation-admin';

const client = createReservationAdminClient();
function entryLabel(e: CalendarEntry) {
  return e.kind === 'MAINTENANCE'
    ? 'Pemeliharaan'
    : e.status === 'AWAITING_PAYMENT'
      ? 'Hold / menunggu pembayaran'
      : reservationLabels[e.status as ReservationState];
}
function monthTitle(month: string) {
  return new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(month + '-01T00:00:00Z'));
}
function CalendarView({ disabled }: { disabled: boolean }) {
  const summaryHeading = useRef<HTMLHeadingElement>(null);
  const summaryOpener = useRef<HTMLElement | null>(null);
  const [month, setMonth] = useState(() => todayJakarta().slice(0, 7)),
    [unit, setUnit] = useState(''),
    [monthInput, setMonthInput] = useState(month),
    [cursor, setCursor] = useState<string | null>(null),
    [back, setBack] = useState<(string | null)[]>([]),
    [revision, setRevision] = useState(0),
    [data, setData] = useState<UnitCalendar | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [layout, setLayout] = useState<'lanes' | 'list'>('lanes'),
    [selected, setSelected] = useState<CalendarEntry | null>(null);
  const [unitOptions, setUnitOptions] = useState<
    { id: string; code: string }[]
  >([]);
  useEffect(() => {
    if (selected) summaryHeading.current?.focus();
  }, [selected]);
  useEffect(() => {
    const abort = new AbortController();
    setData(null);
    setSelected(null);
    setLoading(true);
    setError('');
    if (disabled) return () => abort.abort();
    const q = new URLSearchParams({ month });
    if (unit) q.set('unit_id', unit);
    if (cursor) q.set('after', cursor);
    void client
      .calendar(q, abort.signal)
      .then((d) => {
        if (!abort.signal.aborted) {
          setData(d);
          if (!unit) setUnitOptions(d.units);
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(reservationFailure(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [month, unit, cursor, revision, disabled]);
  function changeMonth(value: string) {
    setMonthInput(value);
    if (!/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(value) || value > '9998-12')
      return;
    setMonth(value);
    setCursor(null);
    setBack([]);
  }
  function shift(delta: number) {
    const d = new Date(month + '-01T00:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + delta);
    const m = d.toISOString().slice(0, 7);
    changeMonth(m);
  }
  const days = data
    ? Math.round((Date.parse(data.end) - Date.parse(data.start)) / 86400000)
    : 0;
  return (
    <div className="space-y-3">
      <section
        className="admin-filters admin-filter-controls"
        aria-label="Pilihan kalender"
      >
        <div className="grid grid-cols-2 items-end gap-2 [&>div:has(>label)]:my-0 lg:grid-cols-[minmax(9rem,13rem)_minmax(8rem,13rem)_auto]">
          <TextField
            label="Bulan kalender"
            type="month"
            value={monthInput}
            min="1000-01"
            max="9998-12"
            disabled={disabled || loading}
            onChange={(event) => changeMonth(event.target.value)}
          />
          <SelectField
            label="Unit kalender"
            value={unit}
            disabled={disabled || loading}
            onChange={(event) => {
              setUnit(event.target.value);
              setCursor(null);
              setBack([]);
            }}
          >
            <option value="">Semua unit</option>
            {unitOptions.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code}
              </option>
            ))}
          </SelectField>
          <div className="col-span-2 flex flex-wrap gap-2 lg:col-span-1">
            <Button
              variant="secondary"
              disabled={disabled || loading}
              aria-label="Bulan sebelumnya"
              className="admin-compact-action admin-icon-action"
              onClick={() => shift(-1)}
            >
              ←
            </Button>
            <Button
              variant="secondary"
              disabled={disabled || loading}
              aria-label="Bulan berikutnya"
              className="admin-compact-action admin-icon-action"
              onClick={() => shift(1)}
            >
              →
            </Button>
            <AdminRefreshButton
              label="Muat ulang kalender"
              disabled={disabled || loading}
              onClick={() => setRevision((n) => n + 1)}
            />
          </div>
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 font-heading text-2xl">{monthTitle(month)}</h2>
        <div className="flex flex-wrap gap-2" aria-label="Tampilan kalender">
          <Button
            variant={layout === 'lanes' ? 'primary' : 'secondary'}
            className="admin-compact-action"
            aria-pressed={layout === 'lanes'}
            onClick={() => setLayout('lanes')}
          >
            Jalur unit
          </Button>
          <Button
            variant={layout === 'list' ? 'primary' : 'secondary'}
            className="admin-compact-action"
            aria-pressed={layout === 'list'}
            onClick={() => setLayout('list')}
          >
            Daftar jadwal
          </Button>
        </div>
      </div>
      <p className="m-0 text-xs text-text-muted">
        Jadwal berisi reservasi dan pemeliharaan. Kesiapan unit diperiksa saat
        serah terima.
      </p>
      {loading && <Feedback kind="loading">Memuat kalender unit…</Feedback>}
      {error && <Feedback kind="error">{error}</Feedback>}
      {data && (
        <>
          {data.items.length === 0 && (
            <Feedback kind="empty">
              Tidak ada jadwal tercatat untuk pilihan ini. Kondisi ini bukan
              jaminan unit tersedia.
            </Feedback>
          )}
          {data.next_cursor && (
            <Feedback kind="notice">
              Masih ada jadwal pada halaman berikutnya. Jalur ini hanya
              menampilkan halaman {back.length + 1}.
            </Feedback>
          )}
          {layout === 'lanes' ? (
            <div
              role="region"
              aria-label="Jadwal bulanan per unit, geser untuk melihat tanggal berikutnya"
              tabIndex={0}
              className="max-w-full overflow-x-auto rounded-card border border-solid border-border bg-surface"
            >
              <div
                className="admin-calendar-grid"
                style={{
                  gridTemplateColumns: `8.25rem repeat(${days}, minmax(2rem, 1fr))`,
                }}
              >
                <span className="admin-calendar-unit bg-surface-soft font-semibold">
                  Unit
                </span>
                {Array.from({ length: days }, (_, day) => (
                  <span
                    key={day}
                    aria-hidden="true"
                    className="border-b border-border bg-surface-soft py-2 text-center text-xs text-text-muted"
                  >
                    {day + 1}
                  </span>
                ))}
                {data.units.map((u) => (
                  <section
                    key={u.id}
                    aria-label={'Jadwal ' + u.code}
                    className="col-span-full grid grid-cols-subgrid"
                  >
                    <div className="admin-calendar-unit border-t border-border bg-surface">
                      <h3 className="m-0 text-sm font-semibold">{u.code}</h3>
                      <p className="m-0 text-xs text-text-muted">
                        {u.is_active ? 'Aktif' : 'Nonaktif'} ·{' '}
                        {u.condition === 'GOOD'
                          ? 'Baik'
                          : u.condition === 'DAMAGED'
                            ? 'Rusak'
                            : u.condition === 'MINOR_DAMAGE'
                              ? 'Rusak ringan'
                              : 'Belum dinilai'}
                      </p>
                      {u.unresolved_physical_history && (
                        <p className="m-0 text-xs font-semibold text-warning">
                          Perlu inspeksi
                        </p>
                      )}
                    </div>
                    <ol
                      className="admin-calendar-lane col-[2/-1] m-0 grid list-none gap-y-1 border-t border-border px-0 py-1"
                      style={{
                        gridTemplateColumns: `repeat(${days},minmax(0,1fr))`,
                        backgroundSize: `calc(100% / ${days}) 100%`,
                      }}
                    >
                      {data.items
                        .filter((e) => e.unit_id === u.id)
                        .map((e) => {
                          const first = Math.max(
                              0,
                              Math.round(
                                (Date.parse(e.start_date) -
                                  Date.parse(data.start)) /
                                  86400000,
                              ),
                            ),
                            last = Math.min(
                              days,
                              Math.round(
                                (Date.parse(e.end_date) -
                                  Date.parse(data.start)) /
                                  86400000,
                              ),
                            );
                          return (
                            <li
                              key={e.kind + e.id}
                              className="min-w-0"
                              style={{
                                gridColumn: `${first + 1} / ${last + 1}`,
                              }}
                            >
                              <button
                                type="button"
                                className={`h-full min-h-9 w-full cursor-pointer rounded-control border px-1.5 py-1 text-left text-xs font-semibold wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${e.kind === 'MAINTENANCE' ? 'border-dashed border-warning bg-surface-soft text-warning' : e.status === 'AWAITING_PAYMENT' ? 'border-dashed border-accent bg-surface-soft text-primary' : 'border-solid border-primary bg-primary text-surface'}`}
                                onClick={(event) => {
                                  summaryOpener.current = event.currentTarget;
                                  setSelected(e);
                                }}
                                aria-label={`${entryLabel(e)} ${e.booking_code ?? u.code}, ${periodText(e.start_date, e.end_date)}`}
                              >
                                <span className="block truncate">
                                  {e.kind === 'MAINTENANCE'
                                    ? 'Rawat'
                                    : e.status === 'AWAITING_PAYMENT'
                                      ? 'Menunggu bayar'
                                      : entryLabel(e)}
                                </span>
                                {e.booking_code && (
                                  <span className="block truncate">
                                    {e.booking_code}
                                  </span>
                                )}
                              </button>
                            </li>
                          );
                        })}
                    </ol>
                  </section>
                ))}
              </div>
            </div>
          ) : (
            <section aria-label="Daftar jadwal unit">
              <ul className="m-0 list-none space-y-4 p-0">
                {data.items.map((e) => (
                  <li
                    key={e.kind + e.id}
                    className="rounded-card border border-solid border-border bg-surface p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <h3 className="m-0 text-lg">
                        {data.units.find((u) => u.id === e.unit_id)?.code}
                      </h3>
                      <StatusBadge
                        tone={
                          e.kind === 'MAINTENANCE' ||
                          e.status === 'AWAITING_PAYMENT'
                            ? 'warning'
                            : 'info'
                        }
                      >
                        {entryLabel(e)}
                      </StatusBadge>
                    </div>
                    <p className="font-semibold">
                      {periodText(e.start_date, e.end_date)}
                    </p>
                    {e.customer_name && <p>{e.customer_name}</p>}
                    {e.reason && (
                      <p className="whitespace-pre-wrap text-sm">{e.reason}</p>
                    )}
                    {e.reservation_id ? (
                      <Link
                        className="inline-flex min-h-11 items-center break-all font-semibold"
                        href={'/admin/reservations/' + e.reservation_id}
                      >
                        Buka reservasi {e.booking_code}
                      </Link>
                    ) : (
                      <Button
                        variant="secondary"
                        onClick={(event) => {
                          summaryOpener.current = event.currentTarget;
                          setSelected(e);
                        }}
                      >
                        Ringkasan pemeliharaan
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.units.length === 0 && (
            <Feedback kind="empty">Belum ada unit untuk ditampilkan.</Feedback>
          )}
          {selected && (
            <section
              className="rounded-card border border-solid border-accent bg-surface p-5"
              aria-label="Ringkasan jadwal"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="mt-0 text-xl" ref={summaryHeading} tabIndex={-1}>
                  Ringkasan jadwal
                </h2>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSelected(null);
                    summaryOpener.current?.focus();
                  }}
                >
                  Tutup ringkasan
                </Button>
              </div>
              <p className="font-semibold">
                {entryLabel(selected)} ·{' '}
                {data.units.find((u) => u.id === selected.unit_id)?.code}
              </p>
              <p>{periodText(selected.start_date, selected.end_date)}</p>
              {selected.customer_name && <p>{selected.customer_name}</p>}
              {selected.reason && (
                <p className="whitespace-pre-wrap">{selected.reason}</p>
              )}
              {selected.reservation_id && (
                <Link
                  className="inline-flex min-h-11 items-center break-all font-semibold"
                  href={'/admin/reservations/' + selected.reservation_id}
                >
                  Buka detail reservasi {selected.booking_code}
                </Link>
              )}
              <p className="mb-0 text-sm text-text-muted">
                Ringkasan jadwal ini bukan hasil pemeriksaan ketersediaan atau
                inspeksi.
              </p>
            </section>
          )}
          {(back.length > 0 || data.next_cursor) && (
            <div className="flex flex-wrap gap-3">
              <Button
                variant="secondary"
                disabled={disabled || loading || !back.length}
                onClick={() => {
                  setCursor(back.at(-1) ?? null);
                  setBack((b) => b.slice(0, -1));
                }}
              >
                Jadwal sebelumnya
              </Button>
              <Button
                variant="secondary"
                disabled={disabled || loading || !data.next_cursor}
                onClick={() => {
                  setBack((b) => [...b, cursor]);
                  setCursor(data.next_cursor);
                }}
              >
                Jadwal berikutnya
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
export function ReservationCalendar() {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return <CalendarView disabled={state.validating} />;
}
