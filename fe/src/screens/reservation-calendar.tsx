'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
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
  function change(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      m = String(f.get('month') ?? '');
    if (!/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(m) || m > '9998-12') {
      setError('Pilih bulan kalender yang valid.');
      return;
    }
    setMonth(m);
    setUnit(String(f.get('unit') ?? ''));
    setCursor(null);
    setBack([]);
    setRevision((n) => n + 1);
  }
  function shift(delta: number) {
    const d = new Date(month + '-01T00:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + delta);
    const m = d.toISOString().slice(0, 7);
    if (!/^[1-9][0-9]{3}-\d{2}$/.test(m) || m > '9998-12') return;
    setMonth(m);
    setCursor(null);
    setBack([]);
  }
  const days = data
    ? Math.round((Date.parse(data.end) - Date.parse(data.start)) / 86400000)
    : 0;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="m-0 max-w-2xl text-text-muted">
          Telusuri pemakaian dan pemeliharaan per unit. Jadwal tidak menjamin
          kesiapan fisik saat penyerahan.
        </p>
        <Link className="self-center font-semibold" href="/admin/reservations">
          Buka daftar reservasi →
        </Link>
      </div>
      <section
        className="rounded-card border border-solid border-border bg-surface p-5 md:p-7"
        aria-label="Pilihan kalender"
      >
        <form
          aria-label="Filter kalender"
          onSubmit={change}
          key={month + ':' + unit}
        >
          <fieldset
            disabled={disabled || loading}
            className="m-0 min-w-0 border-0 p-0"
          >
            <div className="grid items-end gap-x-5 md:grid-cols-[1fr_1fr_auto]">
              <TextField
                name="month"
                type="month"
                label="Bulan kalender"
                required
                defaultValue={month}
                min="1000-01"
                max="9998-12"
              />
              <SelectField
                name="unit"
                label="Unit kalender"
                defaultValue={unit}
              >
                <option value="">Semua unit</option>
                {unitOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code}
                  </option>
                ))}
              </SelectField>
              <Button type="submit" className="my-5">
                Tampilkan kalender
              </Button>
            </div>
          </fieldset>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t [border-top-style:solid] border-border pt-4">
          <div className="flex gap-2">
            <Button
              variant="secondary"
              disabled={disabled || loading}
              onClick={() => shift(-1)}
            >
              Bulan sebelumnya
            </Button>
            <Button
              variant="secondary"
              disabled={disabled || loading}
              onClick={() => shift(1)}
            >
              Bulan berikutnya
            </Button>
          </div>
          <Button
            variant="secondary"
            disabled={disabled || loading}
            onClick={() => setRevision((n) => n + 1)}
          >
            Muat ulang kalender
          </Button>
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 font-heading text-2xl">{monthTitle(month)}</h2>
        <div className="flex flex-wrap gap-2" aria-label="Tampilan kalender">
          <Button
            variant={layout === 'lanes' ? 'primary' : 'secondary'}
            aria-pressed={layout === 'lanes'}
            onClick={() => setLayout('lanes')}
          >
            Jalur unit
          </Button>
          <Button
            variant={layout === 'list' ? 'primary' : 'secondary'}
            aria-pressed={layout === 'list'}
            onClick={() => setLayout('list')}
          >
            Daftar jadwal
          </Button>
        </div>
      </div>
      <Feedback kind="notice">
        Hold tercatat, booking terkonfirmasi, dan pemeliharaan ditampilkan
        dengan label berbeda. Pengembalian dan inspeksi tetap harus lolos
        pemeriksaan stok.
      </Feedback>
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
              aria-label="Jadwal bulanan per unit"
              tabIndex={0}
              className="max-w-full overflow-x-auto rounded-card border border-solid border-border bg-surface p-4 md:p-6"
            >
              <p className="mt-0 text-sm text-text-muted">
                Geser jalur untuk melihat seluruh tanggal, atau gunakan Daftar
                jadwal.
              </p>
              <div className="min-w-[72rem] space-y-6">
                {data.units.map((u) => (
                  <section key={u.id} aria-label={'Jadwal ' + u.code}>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                      <h3 className="m-0 text-lg">{u.code}</h3>
                      <span className="text-sm text-text-muted">
                        {u.is_active ? 'Aktif' : 'Nonaktif'} · kondisi{' '}
                        {u.condition === 'GOOD'
                          ? 'baik'
                          : u.condition === 'DAMAGED'
                            ? 'rusak'
                            : u.condition === 'MINOR_DAMAGE'
                              ? 'rusak ringan'
                              : 'belum dinilai'}
                      </span>
                    </div>
                    {u.unresolved_physical_history && (
                      <p className="text-sm text-warning">
                        Ada handoff yang belum lolos pengembalian/inspeksi.
                        Jadwal kosong tidak menghapus hambatan fisik ini.
                      </p>
                    )}
                    <div
                      className="grid border-b [border-bottom-style:solid] border-border"
                      style={{
                        gridTemplateColumns: `repeat(${days},minmax(0,1fr))`,
                      }}
                      aria-hidden="true"
                    >
                      {Array.from({ length: days }, (_, n) => (
                        <span
                          key={n}
                          className="border-r [border-right-style:solid] border-border p-2 text-center text-xs text-text-muted"
                        >
                          {n + 1}
                        </span>
                      ))}
                    </div>
                    <ol
                      className="m-0 grid list-none gap-y-2 p-0 py-3"
                      style={{
                        gridTemplateColumns: `repeat(${days},minmax(0,1fr))`,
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
                                className={`h-full min-h-16 w-full cursor-pointer rounded-control border px-2 py-3 text-left text-xs font-semibold wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${e.kind === 'MAINTENANCE' ? 'border-dashed border-warning bg-surface-soft text-warning' : e.status === 'AWAITING_PAYMENT' ? 'border-dashed border-accent bg-surface-soft text-primary' : 'border-solid border-primary bg-primary text-surface'}`}
                                onClick={(event) => {
                                  summaryOpener.current = event.currentTarget;
                                  setSelected(e);
                                }}
                                aria-label={`${entryLabel(e)} ${e.booking_code ?? u.code}, ${periodText(e.start_date, e.end_date)}`}
                              >
                                <span className="block truncate">
                                  {entryLabel(e)}
                                </span>
                                {e.booking_code && (
                                  <span className="mt-1 block truncate">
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
                    className="rounded-card border border-solid border-border bg-surface p-5"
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
