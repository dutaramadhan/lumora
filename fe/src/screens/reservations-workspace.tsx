'use client';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { useAdminSession } from '../components/admin/session';
import {
  Button,
  CheckboxField,
  Feedback,
  SelectField,
  StatusBadge,
  TextField,
} from '../components/ui/controls';
import { ReservationManual } from '../components/admin/reservation-manual';
import { ReservationSubmit } from '../components/admin/reservation-submit';
import {
  dateText,
  lastUsage,
  moneyText,
  paymentLabels,
  periodText,
  reservationLabels,
  ReservationStatus,
  timeText,
} from '../components/admin/reservation-display';
import {
  createReservationAdminClient,
  reservationFailure,
  reservationStates,
  type ReservationRow,
  type ReservationDetail,
  type UnitChoice,
  type ReservationCommand,
} from '../lib/api/reservation-admin';
import type { Page } from '../lib/api/payment-admin';
import type { AdminIdentity } from '../lib/api/admin';
import { usagePeriod } from '../lib/availability-period';

const client = createReservationAdminClient();
type Props = { identity: AdminIdentity; disabled: boolean };
function ReservationList({ identity, disabled }: Props) {
  const [query, setQuery] = useState(''),
    [cursor, setCursor] = useState<string | null>(null),
    [back, setBack] = useState<(string | null)[]>([]),
    [rows, setRows] = useState<Page<ReservationRow> | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [filterError, setFilterError] = useState(''),
    [revision, setRevision] = useState(0);
  const [units, setUnits] = useState<UnitChoice[]>([]),
    [unitsError, setUnitsError] = useState(false),
    [manual, setManual] = useState(false),
    [created, setCreated] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setUnitsError(false);
    void client
      .units(abort.signal)
      .then((u) => {
        if (!abort.signal.aborted) setUnits(u);
      })
      .catch(() => {
        if (!abort.signal.aborted) setUnitsError(true);
      });
    return () => abort.abort();
  }, [revision]);
  useEffect(() => {
    const abort = new AbortController();
    setRows(null);
    setLoading(true);
    setError('');
    if (disabled) return () => abort.abort();
    const q = new URLSearchParams(query);
    if (cursor) q.set('after', cursor);
    void client
      .list(q, abort.signal)
      .then((r) => {
        if (!abort.signal.aborted) setRows(r);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(reservationFailure(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [query, cursor, revision, disabled]);
  function filter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (disabled || manual) return;
    const f = new FormData(e.currentTarget),
      q = new URLSearchParams(),
      v = (key: string) => String(f.get(key) ?? '').trim();
    try {
      for (const k of [
        'booking_code',
        'name',
        'whatsapp',
        'status',
        'payment_state',
        'unit_id',
      ])
        if (v(k)) q.set(k, v(k));
      if (v('start') || v('last')) {
        const p = usagePeriod({
          mode: 'range',
          start: v('start'),
          last: v('last'),
          quantity: '1',
        });
        q.set('start', p.start);
        q.set('end', p.end);
      }
      setFilterError('');
      setBack([]);
      setCursor(null);
      setQuery(q.toString());
      setRevision((n) => n + 1);
    } catch (err) {
      setFilterError(
        err instanceof Error ? err.message : 'Periksa periode filter.',
      );
    }
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="m-0 max-w-2xl text-text-muted">
          Temukan reservasi, tinjau unit dan perjanjian awal, lalu jalankan
          tindakan yang sesuai kondisi terkini.
        </p>
        <Button
          disabled={disabled || manual}
          onClick={() => {
            setCreated(null);
            setManual(true);
          }}
        >
          Reservasi manual
        </Button>
      </div>
      {created && (
        <Feedback kind="notice">
          Reservasi manual tercatat. Hold, konfirmasi dan uang tetap diperiksa
          terpisah.{' '}
          <Link href={'/admin/reservations/' + created}>
            Buka detail terbaru
          </Link>
        </Feedback>
      )}
      {manual && (
        <ReservationManual
          identity={identity}
          disabled={disabled}
          onClose={() => {
            setManual(false);
            setRevision((n) => n + 1);
          }}
          onDone={(id) => {
            setManual(false);
            setCreated(id);
            setCursor(null);
            setBack([]);
            setRevision((n) => n + 1);
          }}
        />
      )}
      <section
        className="rounded-card border border-solid border-border bg-surface p-5 md:p-7"
        aria-labelledby="reservation-filter-heading"
      >
        <h2 id="reservation-filter-heading" className="mt-0 text-xl">
          Cari reservasi
        </h2>
        <form aria-label="Filter reservasi" onSubmit={filter}>
          <fieldset
            disabled={disabled || manual}
            className="m-0 min-w-0 border-0 p-0"
          >
            <div className="grid gap-x-5 md:grid-cols-2">
              <TextField
                name="booking_code"
                label="Kode booking"
                maxLength={64}
              />
              <TextField name="name" label="Nama pemesan" maxLength={150} />
            </div>
            <div className="grid gap-x-5 md:grid-cols-2">
              <SelectField name="status" label="Status reservasi">
                <option value="">Semua status</option>
                {reservationStates.map((s) => (
                  <option key={s} value={s}>
                    {reservationLabels[s]}
                  </option>
                ))}
              </SelectField>
              <SelectField name="payment_state" label="Status pembayaran">
                <option value="">Semua pembayaran</option>
                {Object.entries(paymentLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </SelectField>
            </div>
            <details>
              <summary className="cursor-pointer py-2 font-semibold text-primary">
                Filter tanggal, WhatsApp dan unit
              </summary>
              <div className="grid gap-x-5 md:grid-cols-2">
                <TextField
                  type="date"
                  name="start"
                  label="Filter mulai dipakai"
                />
                <TextField
                  type="date"
                  name="last"
                  label="Filter terakhir dipakai"
                  hint="Untuk satu hari, samakan kedua tanggal."
                />
                <TextField
                  type="tel"
                  name="whatsapp"
                  label="WhatsApp pemesan"
                  maxLength={64}
                />
                <SelectField
                  name="unit_id"
                  label="Unit fisik"
                  disabled={unitsError}
                >
                  <option value="">Semua unit</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.code}
                    </option>
                  ))}
                </SelectField>
              </div>
            </details>
            {unitsError && (
              <Feedback kind="notice">
                Pilihan unit belum dapat dimuat. Muat ulang data untuk mencoba
                lagi; filter lain tetap dapat digunakan.
              </Feedback>
            )}
            <div className="mt-4 flex flex-wrap gap-3">
              <Button type="submit">Terapkan filter</Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setRevision((n) => n + 1);
                }}
              >
                Muat ulang data
              </Button>
              <Button
                variant="secondary"
                type="reset"
                onClick={() => {
                  setQuery('');
                  setCursor(null);
                  setBack([]);
                  setFilterError('');
                }}
              >
                Reset filter
              </Button>
              <Link
                className="self-center font-semibold"
                href="/admin/calendar"
              >
                Lihat kalender unit
              </Link>
            </div>
          </fieldset>
        </form>
        {filterError && <Feedback kind="error">{filterError}</Feedback>}
      </section>
      <section aria-label="Daftar reservasi" aria-busy={loading}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="m-0 text-xl">Daftar reservasi</h2>
          {rows && (
            <span className="text-sm text-text-muted">
              {rows.items.length} reservasi pada halaman {back.length + 1}
            </span>
          )}
        </div>
        {loading && (
          <Feedback kind="loading">Memuat daftar reservasi…</Feedback>
        )}
        {error && <Feedback kind="error">{error}</Feedback>}
        {rows?.items.length === 0 && !loading && (
          <Feedback kind="empty">
            Tidak ada reservasi yang sesuai filter.
          </Feedback>
        )}
        <ul className="m-0 grid list-none gap-4 p-0">
          {rows?.items.map((r) => (
            <li
              key={r.id}
              className="rounded-card border border-solid border-border border-l-4 border-l-accent bg-surface p-5 md:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="m-0 text-xs font-semibold uppercase tracking-wider text-text-muted">
                    Reservasi
                  </p>
                  <h3 className="my-2 wrap-anywhere font-heading text-xl">
                    {r.customer_name}
                  </h3>
                  <p className="my-1 break-all font-mono text-xs text-text-muted">
                    {r.code}
                  </p>
                </div>
                <ReservationStatus status={r.status} />
              </div>
              <p className="mb-2 font-semibold">
                {periodText(r.rental_start, r.rental_end)} · {r.quantity} unit
              </p>
              <p className="mt-0 text-sm text-text-muted">
                {r.units.map((u) => u.code).join(' · ')} ·{' '}
                {r.fulfillment === 'DELIVERY' ? 'Diantar' : 'Diambil sendiri'}
              </p>
              <dl className="my-5 grid gap-4 border-y [border-top-style:solid] [border-bottom-style:solid] border-border py-4 sm:grid-cols-3 [&_dd]:m-0 [&_dd]:break-all">
                <div>
                  <dt className="text-sm text-text-muted">Total sewa</dt>
                  <dd className="mt-1! font-semibold">
                    {moneyText(r.rental_total)}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-text-muted">Penerimaan bersih</dt>
                  <dd className="mt-1! font-semibold">
                    {moneyText(r.net_paid)}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-text-muted">Sisa tagihan</dt>
                  <dd className="mt-1! font-semibold">
                    {moneyText(r.outstanding)}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <StatusBadge tone="neutral">
                  {paymentLabels[r.aggregate_payment_state]}
                </StatusBadge>
                <Link
                  className="inline-flex min-h-11 items-center font-semibold"
                  href={'/admin/reservations/' + r.id}
                >
                  Buka reservasi <span className="sr-only">{r.code}</span> →
                </Link>
              </div>
              {BigInt(r.unresolved_received_funds) > 0n && (
                <p className="mb-0 text-sm text-warning">
                  Dana perlu review: {moneyText(r.unresolved_received_funds)}.
                  Belum menjadi kredit sewa.
                </p>
              )}
            </li>
          ))}
        </ul>
        {rows && (
          <div className="mt-5 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              disabled={disabled || manual || loading || !back.length}
              onClick={() => {
                setCursor(back.at(-1) ?? null);
                setBack((b) => b.slice(0, -1));
              }}
            >
              Halaman sebelumnya
            </Button>
            <Button
              variant="secondary"
              disabled={disabled || manual || loading || !rows.next_cursor}
              onClick={() => {
                setBack((b) => [...b, cursor]);
                setCursor(rows.next_cursor);
              }}
            >
              Halaman berikutnya
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

function ReservationActions({
  detail,
  kind,
  identity,
  disabled,
  onClose,
  onDone,
  onStale,
}: {
  detail: ReservationDetail;
  kind: Exclude<ReservationCommand, 'create'>;
  identity: AdminIdentity;
  disabled: boolean;
  onClose: () => void;
  onDone: (id: string) => void;
  onStale: () => void;
}) {
  const title =
    kind === 'reschedule'
      ? 'Ubah tanggal reservasi'
      : kind === 'cancel'
        ? 'Batalkan reservasi'
        : 'Setujui tanpa pembayaran';
  return (
    <ReservationSubmit
      kind={kind}
      id={detail.reservation.id}
      identity={identity}
      disabled={disabled}
      title={title}
      onClose={onClose}
      onDone={onDone}
      onStale={onStale}
      prepare={(form) => {
        const f = new FormData(form),
          v = (key: string) => String(f.get(key) ?? '').trim();
        const p =
          kind === 'reschedule'
            ? usagePeriod({
                mode: 'range',
                start: v('start'),
                last: v('last'),
                quantity: String(detail.reservation.quantity),
              })
            : null;
        return {
          version: detail.reservation.version,
          reason: v('reason'),
          policy_reference: v('policy_reference'),
          ...(p ? { rental_start: p.start, rental_end: p.end } : {}),
          ...(kind === 'approve-without-payment'
            ? { approved: f.get('approved') === 'on' }
            : {}),
        };
      }}
      confirmation={
        <p>
          {kind === 'cancel'
            ? 'Pembatalan tidak membatalkan transaksi provider dan tidak membuat refund otomatis.'
            : kind === 'approve-without-payment'
              ? 'Ini hanya persetujuan booking oleh Owner; tidak mencatat uang diterima.'
              : 'Perjanjian harga awal tidak ditulis ulang. Tenggat hold tidak diperpanjang.'}
        </p>
      }
    >
      <p className="break-all text-sm text-text-muted">
        {detail.reservation.booking_code} · versi {detail.reservation.version}
      </p>
      {kind === 'reschedule' && (
        <>
          <Feedback kind="notice">
            Perubahan tanggal mengikuti kebijakan reschedule yang berlaku.
            Perubahan durasi atau kebijakan yang belum disetujui dapat ditolak.
            Tanggal acara dan janji pengiriman tidak ikut diubah.
          </Feedback>
          <div className="grid gap-x-5 md:grid-cols-2">
            <TextField
              name="start"
              type="date"
              label="Tanggal mulai dipakai"
              required
              defaultValue={detail.reservation.rental_start}
            />
            <TextField
              name="last"
              type="date"
              label="Tanggal terakhir dipakai"
              required
              defaultValue={lastUsage(detail.reservation.rental_end)}
            />
          </div>
        </>
      )}
      {kind === 'cancel' && (
        <Feedback kind="notice">
          Unit hanya dilepas jika aman dan belum diserahkan. Uang dan refund
          diproses terpisah melalui Pembayaran.
        </Feedback>
      )}
      <TextField
        name="reason"
        label="Alasan tindakan"
        required
        maxLength={500}
      />
      <TextField
        name="policy_reference"
        label="Referensi kebijakan yang berlaku"
        required
        maxLength={200}
      />
      {kind === 'approve-without-payment' && (
        <CheckboxField
          name="approved"
          label="Saya sebagai Owner menyetujui booking tanpa mencatat pembayaran"
          required
        />
      )}
    </ReservationSubmit>
  );
}
function ReservationDetailView({
  id,
  identity,
  disabled,
}: { id: string } & Props) {
  const [detail, setDetail] = useState<ReservationDetail | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0),
    [cursor, setCursor] = useState<string | null>(null),
    [back, setBack] = useState<(string | null)[]>([]),
    [message, setMessage] = useState('');
  const [command, setCommand] = useState<{
    kind: Exclude<ReservationCommand, 'create'>;
    snapshot: ReservationDetail;
  } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setDetail(null);
    setError('');
    if (disabled) return () => abort.abort();
    void client
      .detail(id, cursor, abort.signal)
      .then((d) => {
        if (!abort.signal.aborted) setDetail(d);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(reservationFailure(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [id, cursor, revision, disabled]);
  const canEdit =
    detail &&
    ['AWAITING_PAYMENT', 'CONFIRMED', 'PREPARING', 'READY'].includes(
      detail.reservation.status,
    ) &&
    detail.allocations.every(
      (u) =>
        !u.handed_over_at &&
        !u.returned_at &&
        !u.inspection_cleared_at &&
        ['HELD', 'RESERVED'].includes(u.allocation_state),
    );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between gap-3">
        <Link href="/admin/reservations">← Daftar reservasi</Link>
        <Button
          variant="secondary"
          disabled={disabled || Boolean(command)}
          onClick={() => setRevision((n) => n + 1)}
        >
          Muat ulang detail
        </Button>
      </div>
      {message && <Feedback kind="notice">{message}</Feedback>}
      {loading && <Feedback kind="loading">Memuat detail reservasi…</Feedback>}
      {error && <Feedback kind="error">{error}</Feedback>}
      {detail && (
        <>
          <section
            className="rounded-card border border-solid border-border bg-surface p-5 md:p-7"
            aria-labelledby="reservation-detail-heading"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="m-0 text-xs font-semibold uppercase tracking-wider text-text-muted">
                  Detail reservasi
                </p>
                <h2
                  id="reservation-detail-heading"
                  className="my-2 font-heading text-2xl"
                >
                  {detail.customer.full_name}
                </h2>
                <p className="break-all font-mono text-xs">
                  {detail.reservation.booking_code}
                </p>
              </div>
              <ReservationStatus status={detail.reservation.status} />
            </div>
            <p className="text-lg font-semibold">
              {periodText(
                detail.reservation.rental_start,
                detail.reservation.rental_end,
              )}{' '}
              · {detail.reservation.quantity} unit
            </p>
            <dl className="grid gap-4 border-t [border-top-style:solid] border-border pt-4 md:grid-cols-2 [&_dd]:ml-0 [&_dt]:text-sm [&_dt]:text-text-muted">
              <div>
                <dt>WhatsApp pemesan</dt>
                <dd className="wrap-anywhere">{detail.customer.whatsapp}</dd>
              </div>
              <div>
                <dt>Email saat reservasi</dt>
                <dd className="wrap-anywhere">
                  {detail.customer.email ?? 'Tidak diisi'}
                </dd>
              </div>
              <div>
                <dt>Tanggal acara</dt>
                <dd>{dateText(detail.event.date)}</dd>
              </div>
              <div>
                <dt>Tenggat hold awal</dt>
                <dd>{timeText(detail.reservation.hold_expires_at)}</dd>
              </div>
            </dl>
            {detail.event.notes && (
              <p className="whitespace-pre-wrap rounded-control bg-surface-soft p-4">
                {detail.event.notes}
              </p>
            )}
            <div className="mt-5 flex flex-wrap gap-3">
              {canEdit && (
                <>
                  <Button
                    variant="secondary"
                    disabled={disabled || Boolean(command)}
                    onClick={() =>
                      setCommand({ kind: 'reschedule', snapshot: detail })
                    }
                  >
                    Ubah tanggal
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={disabled || Boolean(command)}
                    onClick={() =>
                      setCommand({ kind: 'cancel', snapshot: detail })
                    }
                  >
                    Batalkan reservasi
                  </Button>
                  {identity.role === 'OWNER' &&
                    detail.reservation.status === 'AWAITING_PAYMENT' && (
                      <Button
                        disabled={disabled || Boolean(command)}
                        onClick={() =>
                          setCommand({
                            kind: 'approve-without-payment',
                            snapshot: detail,
                          })
                        }
                      >
                        Setujui tanpa pembayaran
                      </Button>
                    )}
                </>
              )}
              <Link className="self-center" href="/admin/payments">
                Buka pembayaran
              </Link>
            </div>
          </section>
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <section className="rounded-card border border-solid border-border bg-surface p-5 md:p-7">
              <h2 className="mt-0 text-xl">Perjanjian harga awal</h2>
              <p className="text-sm text-text-muted">
                Periode saat persetujuan:{' '}
                {periodText(detail.agreement.start, detail.agreement.end)}.
                Tidak ditulis ulang oleh reschedule.
              </p>
              <dl className="grid grid-cols-2 gap-3 [&_dd]:m-0 [&_dd]:break-all [&_dd]:text-right">
                {(
                  [
                    ['Subtotal sewa', 'rental_subtotal'],
                    ['Pengiriman', 'delivery_fee'],
                    ['Total sewa', 'rental_total'],
                    ['DP sesuai perjanjian', 'dp_due'],
                  ] as const
                ).map(([label, key]) => (
                  <div className="contents" key={key}>
                    <dt>{label}</dt>
                    <dd className="break-all font-semibold">
                      {moneyText(detail.agreement.prices[key])}
                    </dd>
                  </div>
                ))}
              </dl>
              <details className="mt-5">
                <summary className="cursor-pointer font-semibold">
                  Ketentuan saat reservasi
                </summary>
                {(
                  [
                    ['rental', 'Sewa'],
                    ['deposit', 'Jaminan'],
                    ['cancellation', 'Pembatalan'],
                    ['privacy', 'Privasi'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <h3 className="text-base">{label}</h3>
                    <p className="whitespace-pre-wrap text-sm">
                      {detail.agreement.terms[key]}
                    </p>
                  </div>
                ))}
              </details>
            </section>
            <section className="rounded-card border border-solid border-border bg-surface p-5 md:p-7">
              <h2 className="mt-0 text-xl">Pembayaran aktual</h2>
              <StatusBadge tone="neutral">
                {paymentLabels[detail.payments.aggregate_payment_state]}
              </StatusBadge>
              <dl className="mt-5 grid grid-cols-2 gap-3 [&_dd]:m-0 [&_dd]:break-all [&_dd]:text-right">
                {(
                  [
                    ['Penerimaan bersih', 'net_paid'],
                    ['Refund terverifikasi', 'verified_refunds'],
                    ['Sisa tagihan', 'outstanding'],
                    ['Dana perlu ditinjau', 'unresolved_received_funds'],
                    ['Lebih bayar', 'overpaid'],
                  ] as const
                ).map(([label, key]) => (
                  <div className="contents" key={key}>
                    <dt>{label}</dt>
                    <dd className="break-all font-semibold">
                      {moneyText(detail.payments[key])}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mb-0 text-sm text-text-muted">
                Konfirmasi reservasi dan status uang berdiri sendiri. Pembatalan
                tidak berarti uang sudah dikembalikan.
              </p>
            </section>
            <section className="rounded-card border border-solid border-border bg-surface p-5 md:p-7">
              <h2 className="mt-0 text-xl">Unit yang terkait</h2>
              <ul className="m-0 list-none space-y-4 p-0">
                {detail.allocations.map((u) => (
                  <li
                    key={u.id}
                    className="rounded-control border border-solid border-border p-4"
                  >
                    <p className="mt-0 font-semibold">{u.code}</p>
                    <p className="text-sm">
                      {u.allocation_state === 'HELD'
                        ? 'Hold tercatat'
                        : u.allocation_state === 'RESERVED'
                          ? 'Dialokasikan'
                          : u.allocation_state === 'RELEASED'
                            ? 'Alokasi dilepas'
                            : u.allocation_state === 'CLEARED'
                              ? 'Inspeksi selesai'
                              : u.allocation_state === 'HANDED_OVER'
                                ? 'Sudah diserahkan'
                                : 'Menunggu inspeksi'}
                    </p>
                    <dl className="space-y-2 text-sm [&_dd]:m-0 [&_dd]:break-all [&_dt]:text-text-muted">
                      <div>
                        <dt>Diserahkan</dt>
                        <dd>{timeText(u.handed_over_at)}</dd>
                      </div>
                      <div>
                        <dt>Dikembalikan</dt>
                        <dd>{timeText(u.returned_at)}</dd>
                      </div>
                      <div>
                        <dt>Inspeksi lolos</dt>
                        <dd>{timeText(u.inspection_cleared_at)}</dd>
                      </div>
                    </dl>
                    <p className="mb-0 text-sm text-text-muted">
                      Kondisi:{' '}
                      {u.condition === 'GOOD'
                        ? 'Baik'
                        : u.condition === 'MINOR_DAMAGE'
                          ? 'Kerusakan ringan'
                          : u.condition === 'DAMAGED'
                            ? 'Rusak'
                            : 'Belum dinilai'}{' '}
                      · {u.is_active ? 'Aktif' : 'Nonaktif'}. Kesiapan handoff
                      tetap diperiksa sebelum penyerahan.
                    </p>
                  </li>
                ))}
              </ul>
            </section>
            <div className="space-y-6">
              <section className="rounded-card border border-solid border-border bg-surface p-5 md:p-7">
                <h2 className="mt-0 text-xl">Penerimaan unit</h2>
                <p>
                  {detail.fulfillment.type === 'DELIVERY'
                    ? 'Diantar ke alamat pemesan'
                    : 'Diambil sendiri'}
                </p>
                {detail.fulfillment.address && (
                  <p className="whitespace-pre-wrap">
                    {detail.fulfillment.address}
                  </p>
                )}
                {detail.fulfillment.preferred_time && (
                  <p>
                    Waktu yang diminta:{' '}
                    {timeText(detail.fulfillment.preferred_time)}
                  </p>
                )}
                <p className="mb-0 text-sm text-text-muted">
                  Rincian ini bukan bukti pengiriman atau handoff selesai.
                </p>
              </section>
              <section className="rounded-card border border-solid border-border bg-surface-soft p-5 md:p-7">
                <h2 className="mt-0 text-xl">Jaminan terpisah</h2>
                <p>
                  Ekspektasi perjanjian:{' '}
                  <strong>{moneyText(detail.deposit.expected_amount)}</strong>
                </p>
                <p className="mb-0 text-sm text-text-muted">
                  Pencatatan penerimaan, penggunaan dan pengembalian jaminan
                  belum tersedia. Nilai ini bukan saldo jaminan aktual atau
                  penerimaan sewa.
                </p>
              </section>
            </div>
          </div>
          <section
            className="rounded-card border border-solid border-border bg-surface p-5 md:p-7"
            aria-labelledby="timeline-heading"
          >
            <h2 id="timeline-heading" className="mt-0 text-xl">
              Riwayat reservasi
            </h2>
            {detail.timeline.items.length === 0 ? (
              <Feedback kind="empty">Belum ada riwayat yang tercatat.</Feedback>
            ) : (
              <ol className="m-0 list-none space-y-5 border-l-2 [border-left-style:solid] border-border pl-5">
                {detail.timeline.items.map((t) => (
                  <li key={t.kind + ':' + t.id} className="min-w-0">
                    <p className="m-0 text-xs text-text-muted">
                      {timeText(t.created_at)}
                    </p>
                    <h3 className="my-1 wrap-anywhere text-base">
                      {(
                        {
                          MANUAL_CREATED: 'Reservasi manual dicatat',
                          RESCHEDULED: 'Tanggal reservasi diubah',
                          CANCELLED: 'Reservasi dibatalkan',
                          UNPAID_APPROVED: 'Owner menyetujui tanpa pembayaran',
                        } as Record<string, string>
                      )[t.action] ??
                        (t.kind === 'PAYMENT_EVENT'
                          ? 'Observasi pembayaran tercatat'
                          : t.kind === 'ACTIVITY'
                            ? 'Aktivitas reservasi tercatat'
                            : t.action)}
                    </h3>
                    {t.reason && (
                      <p className="my-1 whitespace-pre-wrap text-sm">
                        {t.reason}
                      </p>
                    )}
                    {t.policy && (
                      <p className="my-1 text-sm text-text-muted">
                        Kebijakan: {t.policy}
                      </p>
                    )}
                    {t.change && (
                      <p className="my-1 text-sm">
                        Periode setelah tindakan:{' '}
                        {periodText(t.change.start, t.change.end)}
                      </p>
                    )}
                    {t.actor_id && (
                      <p className="my-1 break-all font-mono text-xs text-text-muted">
                        ID petugas: {t.actor_id}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            )}
            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                variant="secondary"
                disabled={disabled || Boolean(command) || !back.length}
                onClick={() => {
                  setCursor(back.at(-1) ?? null);
                  setBack((b) => b.slice(0, -1));
                }}
              >
                Riwayat lebih baru
              </Button>
              <Button
                variant="secondary"
                disabled={
                  disabled || Boolean(command) || !detail.timeline.next_cursor
                }
                onClick={() => {
                  setBack((b) => [...b, cursor]);
                  setCursor(detail.timeline.next_cursor);
                }}
              >
                Riwayat lebih lama
              </Button>
            </div>
          </section>
        </>
      )}
      {command && (
        <ReservationActions
          detail={command.snapshot}
          kind={command.kind}
          identity={identity}
          disabled={disabled}
          onClose={() => {
            setCommand(null);
            setRevision((n) => n + 1);
          }}
          onDone={() => {
            setCommand(null);
            setMessage(
              'Perintah tercatat. Detail dan saldo terkini sedang dimuat ulang.',
            );
            setCursor(null);
            setBack([]);
            setRevision((n) => n + 1);
          }}
          onStale={() => {
            setCommand(null);
            setMessage(
              'Data reservasi berubah. Periksa detail terbaru sebelum membuat perintah baru.',
            );
            setRevision((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
export function ReservationsWorkspace({ detailId }: { detailId?: string }) {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return detailId ? (
    <ReservationDetailView
      key={detailId}
      id={detailId}
      identity={state.identity}
      disabled={state.validating}
    />
  ) : (
    <ReservationList identity={state.identity} disabled={state.validating} />
  );
}
