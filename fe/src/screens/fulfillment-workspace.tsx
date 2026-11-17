'use client';

import { AdminIcon } from '../components/admin/admin-icon';
import { AdminRecordTable } from '../components/admin/record-table';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import { OperationalCommand } from '../components/admin/operational-command';
import {
  EvidenceUpload,
  PrivateEvidence,
} from '../components/admin/private-evidence';
import {
  Button,
  CheckboxField,
  Feedback,
  SelectField,
  TextField,
} from '../components/ui/controls';
import {
  dateText,
  moneyText,
  periodText,
  lastUsage,
  ReservationStatus,
  timeText,
  todayJakarta,
  reservationLabels,
} from '../components/admin/reservation-display';
import {
  createFulfillmentAdminClient,
  definitiveFulfillmentFailure,
  fulfillmentFailure,
  wibInstant,
  type FulfillmentAction,
  type FulfillmentDetail,
  type FulfillmentRow,
  type NumberPage,
  type DepositRead,
} from '../lib/api/fulfillment-admin';
import type { AdminIdentity } from '../lib/api/admin';
import { usagePeriod } from '../lib/availability-period';
const client = createFulfillmentAdminClient();
const labels: Record<FulfillmentAction, string> = {
  prepare: 'Mulai persiapan',
  ready: 'Tandai siap diserahkan',
  handover: 'Catat serah terima',
  collect: 'Catat penerimaan deposit',
};
function Pager({
  page,
  more,
  disabled,
  onPage,
}: {
  page: number;
  more: boolean;
  disabled: boolean;
  onPage: (n: number) => void;
}) {
  if (page === 1 && !more) return null;
  return (
    <nav
      aria-label="Halaman riwayat"
      className="my-5 flex flex-wrap items-center gap-3"
    >
      <Button
        variant="secondary"
        disabled={disabled || page === 1}
        onClick={() => onPage(page - 1)}
      >
        Sebelumnya
      </Button>
      <span>Halaman {page}</span>
      <Button
        variant="secondary"
        disabled={disabled || !more}
        onClick={() => onPage(page + 1)}
      >
        Berikutnya
      </Button>
    </nav>
  );
}
export function FulfillmentWorkspace({ detailId }: { detailId?: string }) {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return detailId ? (
    <FulfillmentRecord
      key={detailId}
      id={detailId}
      identity={state.identity}
      disabled={state.validating}
    />
  ) : (
    <FulfillmentList disabled={state.validating} />
  );
}
function FulfillmentList({ disabled }: { disabled: boolean }) {
  const [query, setQuery] = useState(() =>
      new URLSearchParams({
        start: todayJakarta(),
        end: usagePeriod({
          mode: 'single',
          start: todayJakarta(),
          last: '',
          quantity: '1',
        }).end,
        page: '1',
      }).toString(),
    ),
    [data, setData] = useState<NumberPage<FulfillmentRow> | null>(null),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0),
    [loaded, setLoaded] = useState('');
  useEffect(() => {
    const a = new AbortController();
    client
      .list(new URLSearchParams(query), a.signal)
      .then((v) => {
        if (!a.signal.aborted) {
          setData(v);
          setLoaded(query);
          setError('');
        }
      })
      .catch(() => {
        if (!a.signal.aborted) {
          setError('Daftar belum dapat dimuat. Periksa koneksi dan coba lagi.');
          setLoaded(query);
          setData(null);
        }
      });
    return () => a.abort();
  }, [query, retry]);
  const busy = loaded !== query,
    current = loaded === query ? data : null;
  function filter(form: HTMLFormElement) {
    try {
      const f = new FormData(form),
        p = usagePeriod({
          mode: 'range',
          start: String(f.get('start')),
          last: String(f.get('last')),
          quantity: '1',
        }),
        q = new URLSearchParams({ start: p.start, end: p.end, page: '1' });
      for (const k of ['method', 'status']) {
        const v = String(f.get(k));
        if (v) q.set(k, v);
      }
      setQuery(q.toString());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Periksa tanggal.');
    }
  }
  const filters = new URLSearchParams(query);
  const presets = [
    { label: 'Hari ini', from: 0, to: 0 },
    { label: 'Mendatang (31 hari)', from: 0, to: 30 },
    { label: 'Selesai (31 hari)', from: -30, to: 0, status: 'COMPLETED' },
  ];
  function dateAt(offset: number) {
    return new Date(
      Date.parse(todayJakarta() + 'T00:00:00Z') + offset * 86400000,
    )
      .toISOString()
      .slice(0, 10);
  }
  return (
    <>
      <div className="admin-filter-bar">
        <div className="flex flex-wrap gap-2" aria-label="Periode pengiriman">
          {presets.map(({ label, from, to, status }) => {
            const p = usagePeriod({
              mode: 'range',
              start: dateAt(from),
              last: dateAt(to),
              quantity: '1',
            });
            const active =
              filters.get('start') === p.start &&
              filters.get('end') === p.end &&
              (filters.get('status') ?? '') === (status ?? '') &&
              !filters.has('method');
            return (
              <Button
                key={label}
                className="admin-compact-action"
                disabled={disabled}
                variant={active ? 'primary' : 'secondary'}
                aria-pressed={active}
                onClick={() => {
                  setQuery(
                    new URLSearchParams({
                      start: p.start,
                      end: p.end,
                      page: '1',
                      ...(status ? { status } : {}),
                    }).toString(),
                  );
                  setError('');
                }}
              >
                {label}
              </Button>
            );
          })}
        </div>
        <details className="admin-filter-disclosure admin-filter-controls">
          <summary className="admin-filter-toggle">
            <AdminIcon name="filter" />
            Filter
          </summary>
          <form
            className="admin-filter-panel"
            aria-label="Filter pengiriman"
            key={[
              filters.get('start'),
              filters.get('end'),
              filters.get('method'),
              filters.get('status'),
            ].join('/')}
            onSubmit={(e) => {
              e.preventDefault();
              filter(e.currentTarget);
            }}
          >
            <fieldset
              disabled={disabled}
              className="m-0 grid min-w-0 items-start gap-x-4 border-0 p-0 sm:grid-cols-2 xl:grid-cols-4"
            >
              <TextField
                label="Mulai jadwal"
                name="start"
                type="date"
                defaultValue={filters.get('start') ?? todayJakarta()}
                required
              />
              <TextField
                label="Tanggal terakhir"
                name="last"
                type="date"
                defaultValue={lastUsage(filters.get('end')!)}
                required
              />
              <SelectField
                label="Metode penerimaan"
                name="method"
                defaultValue={filters.get('method') ?? ''}
              >
                <option value="">Semua metode</option>
                <option value="DELIVERY">Diantar</option>
                <option value="PICKUP">Diambil pelanggan</option>
              </SelectField>
              <SelectField
                label="Status reservasi"
                name="status"
                defaultValue={filters.get('status') ?? ''}
              >
                <option value="">Semua status</option>
                {(
                  [
                    'CONFIRMED',
                    'PREPARING',
                    'READY',
                    'ON_RENT',
                    'RETURNED',
                    'COMPLETED',
                    'CANCELLED',
                  ] as const
                ).map((s) => (
                  <option key={s} value={s}>
                    {reservationLabels[s]}
                  </option>
                ))}
              </SelectField>
              <Button
                type="submit"
                className="admin-compact-action justify-self-start"
              >
                Terapkan
              </Button>
            </fieldset>
          </form>
        </details>
      </div>
      {busy && <Feedback kind="loading">Memuat jadwal…</Feedback>}
      {error && (
        <Feedback kind="error">
          {error}
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => setRetry((n) => n + 1)}
          >
            Coba muat ulang
          </Button>
        </Feedback>
      )}
      {current && (
        <>
          <p>
            Rentang aktif:{' '}
            {periodText(
              new URLSearchParams(query).get('start')!,
              new URLSearchParams(query).get('end')!,
            )}
            .
          </p>
          {!current.items.length && (
            <Feedback kind="empty">
              Tidak ada pengiriman atau pickup dalam filter ini.
            </Feedback>
          )}
          <AdminRecordTable
            label="Jadwal pengiriman dan pickup"
            columns={['Booking', 'Jadwal', 'Metode', 'Status']}
            rows={current.items.map((r) => ({
              key: r.id,
              cells: [
                <>
                  <h2>
                    <Link href={`/admin/deliveries/${r.id}`}>{r.code}</Link>
                  </h2>
                  <p>
                    {r.customer_name} · {r.quantity} unit
                  </p>
                </>,
                <>
                  {r.preferred_time
                    ? timeText(r.preferred_time)
                    : dateText(r.scheduled_date)}
                  <p className="text-xs text-text-muted">
                    Sewa {periodText(r.rental_start, r.rental_end)}
                  </p>
                </>,
                r.fulfillment === 'DELIVERY' ? 'Diantar' : 'Diambil pelanggan',
                <ReservationStatus status={r.status} />,
              ],
            }))}
          />
          {(current.page > 1 || current.has_more) && (
            <Pager
              page={current.page}
              more={current.has_more}
              disabled={disabled || busy}
              onPage={(n) => {
                const q = new URLSearchParams(query);
                q.set('page', String(n));
                setQuery(q.toString());
              }}
            />
          )}
        </>
      )}
    </>
  );
}
function FulfillmentRecord({
  id,
  identity,
  disabled,
}: {
  id: string;
  identity: AdminIdentity;
  disabled: boolean;
}) {
  const [data, setData] = useState<FulfillmentDetail | null>(null),
    [deposit, setDeposit] = useState<DepositRead | null>(null),
    [page, setPage] = useState(1),
    [depositPage, setDepositPage] = useState(1),
    [reload, setReload] = useState(0),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [action, setAction] = useState<FulfillmentAction | null>(null),
    [uploadBusy, setUploadBusy] = useState(false);
  useEffect(() => {
    const a = new AbortController();
    Promise.all([
      client.detail(id, page, a.signal),
      client.deposit(id, depositPage, a.signal),
    ])
      .then(([d, p]) => {
        if (!a.signal.aborted) {
          setData(d);
          setDeposit(p);
          setBusy(false);
          setError('');
        }
      })
      .catch(() => {
        if (!a.signal.aborted) {
          setData(null);
          setDeposit(null);
          setBusy(false);
          setError(
            'Detail belum dapat dimuat. Tidak ada tindakan yang dikirim.',
          );
        }
      });
    return () => a.abort();
  }, [id, page, depositPage, reload]);
  function refresh(message = '') {
    setAction(null);
    setUploadBusy(false);
    setBusy(true);
    setNotice(message);
    setReload((n) => n + 1);
  }
  function openAction(next: FulfillmentAction) {
    setNotice('');
    setAction(next);
  }
  if (busy)
    return <Feedback kind="loading">Memuat detail operasional…</Feedback>;
  if (!data || !deposit)
    return (
      <>
        <Feedback kind="error">{error}</Feedback>
        <Button disabled={disabled} onClick={() => refresh()}>
          Coba muat ulang
        </Button>
        <p>
          <Link href="/admin/deliveries">Kembali ke jadwal</Link>
        </p>
      </>
    );
  const r = data.reservation,
    canHandover =
      data.fulfillment.method === 'PICKUP'
        ? ['CONFIRMED', 'PREPARING', 'READY'].includes(r.status)
        : r.status === 'READY';
  const blockers: string[] = [];
  if (
    BigInt(data.payments.review_attempts) > 0n ||
    BigInt(data.payments.unresolved_received_funds) > 0n
  )
    blockers.push(
      'Pembayaran memerlukan review. Selesaikan rekonsiliasi di Pembayaran.',
    );
  if (BigInt(data.payments.net_paid) < BigInt(r.dp_due))
    blockers.push('DP terverifikasi belum mencukupi. Periksa Pembayaran.');
  if (BigInt(data.deposit.held_amount) < BigInt(data.deposit.expected_amount))
    blockers.push(
      'Deposit aktual belum mencukupi. Catat penerimaan deposit yang benar.',
    );
  if (
    data.units.some(
      (u) =>
        !u.is_active ||
        u.condition !== 'GOOD' ||
        u.allocation_state !== 'RESERVED' ||
        u.handed_over_at ||
        u.returned_at ||
        u.inspection_cleared_at,
    )
  )
    blockers.push(
      'Alokasi atau kondisi unit belum memenuhi syarat. Periksa Inventaris dan riwayat pengembalian/inspeksi.',
    );
  const collectionOpen =
    ['CONFIRMED', 'PREPARING', 'READY'].includes(r.status) &&
    !data.units.some((u) => u.handed_over_at) &&
    !deposit.ledger.claim_id;
  function prepare(form: HTMLFormElement): Record<string, unknown> {
    const f = new FormData(form),
      reason = String(f.get('reason') ?? '').trim();
    if (!reason) throw new Error('Isi alasan pencatatan.');
    if (action === 'collect') {
      const amount = String(f.get('amount') ?? '');
      if (
        !/^[1-9]\d{0,18}$/.test(amount) ||
        BigInt(amount) > 9223372036854775807n
      )
        throw new Error(
          'Isi nominal rupiah bulat positif dalam batas yang didukung.',
        );
      const evidence = String(f.get('deposit_evidence') ?? '');
      if (!evidence)
        throw new Error('Unggah bukti penerimaan deposit terlebih dahulu.');
      return {
        ledger_version: deposit!.ledger.version,
        amount,
        method: String(f.get('method')).trim(),
        reference: String(f.get('reference')).trim(),
        evidence_id: evidence,
        occurred_at: wibInstant(String(f.get('deposit_time'))),
        reason,
        confirmed_received: f.get('confirmed_received') === 'on',
      };
    }
    const body: Record<string, unknown> = { version: r.version, reason };
    if (action === 'handover') {
      if (f.get('all_units') !== 'on')
        throw new Error('Konfirmasikan penyerahan seluruh unit.');
      body.units = data!.units.map((u) => {
        const evidence = String(f.get(`evidence_${u.id}`) ?? '');
        if (!evidence) throw new Error(`Unggah bukti untuk ${u.code}.`);
        return {
          reservation_unit_id: u.id,
          recipient: String(f.get(`recipient_${u.id}`) ?? '').trim(),
          occurred_at: wibInstant(String(f.get(`time_${u.id}`))),
          evidence_id: evidence,
        };
      });
    }
    return body;
  }
  return (
    <>
      <p>
        <Link href="/admin/deliveries">Kembali ke jadwal</Link> ·{' '}
        <Link href={`/admin/reservations/${id}`}>Detail reservasi</Link>
      </p>
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      <header className="my-6">
        <p className="text-text-muted">
          Operasional ·{' '}
          {data.fulfillment.method === 'PICKUP'
            ? 'Diambil pelanggan'
            : 'Diantar'}
        </p>
        <h2>{r.code}</h2>
        <ReservationStatus status={r.status} />
        <p>
          {data.customer.full_name} · {data.customer.whatsapp}
        </p>
      </header>
      <section
        aria-label="Jadwal dan tujuan"
        className="my-5 rounded-card border border-solid border-border bg-surface p-5"
      >
        <h2 className="mt-0">Jadwal dan tujuan</h2>
        <p>
          Pemakaian: {periodText(r.rental_start, r.rental_end)} · {r.quantity}{' '}
          unit. Hari terakhir masih dipakai.
        </p>
        <p>
          Rencana penyerahan:{' '}
          {data.fulfillment.preferred_time
            ? timeText(data.fulfillment.preferred_time)
            : dateText(r.rental_start) + ' · Jam belum ditetapkan'}
        </p>
        {data.fulfillment.method === 'DELIVERY' ? (
          <p className="whitespace-pre-wrap wrap-anywhere">
            Alamat pengiriman: {data.fulfillment.address}
          </p>
        ) : (
          <p>Pengambilan oleh pelanggan; tidak ada alamat pengiriman.</p>
        )}
        <p className="text-text-muted">
          Catat waktu serah terima yang sebenarnya. Jadwal rencana tetap
          tersimpan.
        </p>
      </section>
      <section
        aria-label="Pembayaran dan deposit"
        className="my-5 rounded-card border border-solid border-border bg-surface p-5"
      >
        <h2 className="mt-0">Pembayaran dan deposit</h2>
        <dl className="grid gap-3 sm:grid-cols-2">
          {[
            ['DP sesuai pesanan', r.dp_due],
            ['Sewa terverifikasi bersih', data.payments.net_paid],
            ['Sisa sewa', data.payments.outstanding],
            ['Deposit yang disyaratkan', data.deposit.expected_amount],
            ['Deposit aktual dipegang', deposit.ledger.held],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className="m-0 font-semibold">{moneyText(value!)}</dd>
            </div>
          ))}
        </dl>
        <p>
          Periksa DP dan deposit sebelum serah terima. Sisa sewa tetap ditagih.
        </p>
        <Link href="/admin/payments">Periksa pembayaran sewa</Link>
      </section>
      <section aria-label="Unit dan penyerahan aktual">
        <h2>Unit dan penyerahan aktual</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {data.units.map((u) => {
            const actual = data.movements.find(
              (m) => m.reservation_unit_id === u.id,
            );
            return (
              <article
                key={u.id}
                className="rounded-card border border-solid border-border bg-surface p-5 wrap-anywhere"
              >
                <h3 className="mt-0">{u.code}</h3>
                <p>
                  {u.is_active ? 'Aktif' : 'Nonaktif'} ·{' '}
                  {u.condition === 'GOOD'
                    ? 'Baik'
                    : u.condition === 'MINOR_DAMAGE'
                      ? 'Kerusakan ringan'
                      : u.condition === 'DAMAGED'
                        ? 'Rusak'
                        : 'Belum dinilai'}
                </p>
                <p>Penyerahan aktual: {timeText(u.handed_over_at, 'medium')}</p>
                {actual && (
                  <>
                    <p>Penerima: {actual.recipient}</p>
                    <p>Dicatat oleh: {actual.actor_id}</p>
                    <PrivateEvidence
                      key={actual.evidence_id}
                      id={actual.evidence_id}
                      disabled={disabled}
                    />
                  </>
                )}
                <p>Pengembalian aktual: {timeText(u.returned_at, 'medium')}</p>
                <p>
                  Lolos inspeksi: {timeText(u.inspection_cleared_at, 'medium')}
                </p>
              </article>
            );
          })}
        </div>
        <p>Pastikan kondisi fisik unit siap sebelum menyerahkannya.</p>
        <Link href="/admin/inventory">Periksa inventaris</Link>
      </section>
      {blockers.length > 0 && canHandover && (
        <Feedback kind="notice">
          <p>Serah terima belum dapat dicatat:</p>
          <ul>
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Feedback>
      )}
      {!action ? (
        <div className="my-6 flex flex-wrap gap-3">
          {r.status === 'CONFIRMED' && (
            <Button disabled={disabled} onClick={() => openAction('prepare')}>
              {labels.prepare}
            </Button>
          )}
          {r.status === 'PREPARING' && (
            <Button disabled={disabled} onClick={() => openAction('ready')}>
              {labels.ready}
            </Button>
          )}
          {canHandover && (
            <Button
              disabled={disabled || blockers.length > 0}
              onClick={() => openAction('handover')}
            >
              {labels.handover}
            </Button>
          )}
          {collectionOpen && (
            <Button
              variant="secondary"
              disabled={disabled}
              onClick={() => openAction('collect')}
            >
              {labels.collect}
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => refresh()}
          >
            Muat data terbaru
          </Button>
        </div>
      ) : (
        <OperationalCommand
          key={action}
          sendCommand={(body, key) =>
            client.command(action, id, body, key, identity.csrf)
          }
          isDefinitive={definitiveFulfillmentFailure}
          errorMessage={fulfillmentFailure}
          title={labels[action]}
          disabled={disabled || uploadBusy}
          prepare={prepare}
          onClose={() => refresh()}
          onDone={() => refresh('Perubahan tersimpan.')}
          onStale={() =>
            refresh(
              'Versi atau alokasi berubah. Formulir lama ditutup; tinjau data terbaru.',
            )
          }
          summary={(body) => (
            <div className="wrap-anywhere">
              <p>
                {r.code} · {labels[action]}
              </p>
              <p>Alasan: {String(body.reason)}</p>
              {action === 'collect' ? (
                <>
                  <p>
                    Deposit aktual diterima: {moneyText(String(body.amount))} ·{' '}
                    {String(body.method)}
                  </p>
                  <p>Referensi: {String(body.reference)}</p>
                  <p>
                    Waktu penerimaan:{' '}
                    {timeText(String(body.occurred_at), 'medium')}
                  </p>
                </>
              ) : action === 'handover' ? (
                <ul>
                  {(
                    body.units as {
                      reservation_unit_id: string;
                      recipient: string;
                      occurred_at: string;
                    }[]
                  ).map((u) => (
                    <li key={u.reservation_unit_id}>
                      {
                        data.units.find((a) => a.id === u.reservation_unit_id)
                          ?.code
                      }{' '}
                      · {u.recipient} · {timeText(u.occurred_at, 'medium')} ·
                      bukti privat disertakan
                    </li>
                  ))}
                </ul>
              ) : (
                <p>
                  Hanya tahap persiapan yang dicatat; belum ada penyerahan
                  aktual.
                </p>
              )}
            </div>
          )}
        >
          {action === 'handover' && (
            <>
              <p>
                {data.fulfillment.method === 'PICKUP'
                  ? 'Pickup boleh langsung dari Dikonfirmasi atau Disiapkan. Tahap yang dilewati akan dicatat.'
                  : 'Pengiriman wajib melalui tahap Siap diserahkan.'}{' '}
                Seluruh {r.quantity} unit harus diserahkan dalam satu perintah.
              </p>
              {data.units.map((u) => (
                <section
                  key={u.id}
                  aria-label={`Penyerahan ${u.code}`}
                  className="my-5 border border-solid border-border p-4"
                >
                  <h3>{u.code}</h3>
                  <TextField
                    label={`Penerima ${u.code}`}
                    name={`recipient_${u.id}`}
                    maxLength={150}
                    required
                  />
                  <TextField
                    label={`Waktu aktual ${u.code} (WIB)`}
                    name={`time_${u.id}`}
                    type="datetime-local"
                    step={1}
                    required
                  />
                  <EvidenceUpload
                    name={`evidence_${u.id}`}
                    label={`Bukti ${u.code}`}
                    csrf={identity.csrf}
                    disabled={disabled}
                    onBusy={setUploadBusy}
                  />
                </section>
              ))}
              <CheckboxField
                name="all_units"
                label="Saya mengonfirmasi seluruh unit benar-benar diserahkan sesuai isian"
                required
              />
            </>
          )}
          {action === 'collect' && (
            <>
              <p>
                Catat hanya uang deposit yang benar-benar diterima. Unggahan
                bukti tidak mencatat uang secara otomatis.
              </p>
              <TextField
                label="Nominal deposit diterima (rupiah)"
                name="amount"
                inputMode="numeric"
                pattern="[1-9][0-9]*"
                maxLength={19}
                required
              />
              <TextField
                label="Metode penerimaan"
                name="method"
                maxLength={40}
                required
              />
              <TextField
                label="Referensi penerimaan"
                name="reference"
                maxLength={200}
                required
              />
              <TextField
                label="Waktu penerimaan (WIB)"
                type="datetime-local"
                step={1}
                name="deposit_time"
                required
              />
              <EvidenceUpload
                name="deposit_evidence"
                label="Bukti deposit"
                csrf={identity.csrf}
                disabled={disabled}
                onBusy={setUploadBusy}
              />
              <CheckboxField
                name="confirmed_received"
                label="Saya memastikan uang deposit ini benar-benar telah diterima"
                required
              />
            </>
          )}
          <TextField
            label="Alasan pencatatan"
            name="reason"
            maxLength={500}
            required
          />
        </OperationalCommand>
      )}
      <section aria-label="Riwayat operasional">
        <h2>Riwayat operasional</h2>
        {!data.history.items.length && <p>Belum ada pencatatan operasional.</p>}
        <ol className="grid gap-4 p-0 [list-style:none]">
          {data.history.items.map((e) => (
            <li
              key={e.id}
              className="rounded-card border border-solid border-border p-4 wrap-anywhere"
            >
              <p>
                {e.action === 'PREPARED'
                  ? 'Persiapan dimulai'
                  : e.action === 'READY'
                    ? 'Ditandai siap'
                    : 'Serah terima dicatat'}{' '}
                · {timeText(e.recorded_at)}
              </p>
              <p>
                {reservationLabels[e.previous_status]} →{' '}
                {reservationLabels[e.next_status]}
              </p>
              {e.skipped_statuses.length > 0 && (
                <p>
                  Tahap dilewati:{' '}
                  {e.skipped_statuses
                    .map(
                      (s) =>
                        reservationLabels[s as keyof typeof reservationLabels],
                    )
                    .join(', ')}
                </p>
              )}
              <p>{e.reason}</p>
              <p>Operator: {e.actor_id}</p>
            </li>
          ))}
        </ol>
        <Pager
          page={page}
          more={data.history.has_more}
          disabled={disabled || !!action}
          onPage={(n) => {
            setBusy(true);
            setPage(n);
          }}
        />
      </section>
      <section aria-label="Riwayat deposit">
        <h2>Riwayat deposit aktual</h2>
        {!deposit.history.items.length && (
          <p>Belum ada pergerakan deposit aktual.</p>
        )}
        <ol className="grid gap-4 p-0 [list-style:none]">
          {deposit.history.items.map((e) => (
            <li
              key={e.id}
              className="rounded-card border border-solid border-border p-4 wrap-anywhere"
            >
              <p>
                {e.movement_type === 'COLLECTED'
                  ? 'Diterima'
                  : e.movement_type === 'USED'
                    ? 'Dipakai'
                    : 'Dikembalikan'}{' '}
                · {moneyText(e.amount)}
              </p>
              <p>
                Aktual: {timeText(e.occurred_at, 'medium')} · Dicatat:{' '}
                {timeText(e.recorded_at)}
              </p>
              <p>
                {e.method} · {e.reference}
              </p>
              <p>
                {e.reason} · Operator: {e.actor_id}
              </p>
              <PrivateEvidence
                key={e.evidence_id}
                id={e.evidence_id}
                disabled={disabled}
              />
            </li>
          ))}
        </ol>
        <Pager
          page={depositPage}
          more={deposit.history.has_more}
          disabled={disabled || !!action}
          onPage={(n) => {
            setBusy(true);
            setDepositPage(n);
          }}
        />
      </section>
    </>
  );
}
