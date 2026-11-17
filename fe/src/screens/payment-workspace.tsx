'use client';

import { AdminIcon, AdminRefreshButton } from '../components/admin/admin-icon';
import { AdminRecordTable } from '../components/admin/record-table';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAdminSession } from '../components/admin/session';
import {
  Button,
  TextField,
  SelectField,
  Feedback,
} from '../components/ui/controls';
import {
  PaymentCommand,
  type PaymentCommandContext,
} from '../components/admin/payment-command';
import type { AdminIdentity } from '../lib/api/admin';
import {
  createPaymentAdminClient,
  paymentAdminFailure,
  paymentStates,
  type Page,
  type PaymentRecord,
  type PaymentDetail,
  type BookingBalance,
  type Balance,
  type ReviewCase,
} from '../lib/api/payment-admin';
import { rupiah } from '../lib/api/public-catalog';
import { PaymentEvidence } from '../components/admin/payment-evidence';
const client = createPaymentAdminClient();
const labels = {
  PENDING: 'Menunggu verifikasi',
  PAID: 'Diterima terverifikasi',
  FAILED: 'Gagal',
  EXPIRED: 'Kedaluwarsa',
  CANCELLED: 'Dibatalkan',
  PAID_NEEDS_REVIEW: 'Perlu ditinjau',
};
const when = (v: string | null) =>
  v
    ? new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta',
      }).format(new Date(v)) + ' WIB'
    : 'Belum tercatat';
const card =
  'rounded-card border border-solid border-border bg-surface p-5 md:p-7';
function periodLabel(r: BookingBalance['reservation']) {
  const format = (date: string) =>
    new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'long',
      timeZone: 'UTC',
    }).format(new Date(date + 'T00:00:00Z'));
  const last = new Date(Date.parse(r.rental_end + 'T00:00:00Z') - 86400000)
    .toISOString()
    .slice(0, 10);
  return (
    format(r.rental_start) +
    (last !== r.rental_start ? ' sampai ' + format(last) : '') +
    ' · ' +
    r.quantity +
    ' unit'
  );
}
function BalanceView({ balance: b }: { balance: Balance }) {
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 text-sm [&_dd]:m-0 [&_dd]:text-right">
      {(
        [
          ['Total sewa', b.rental_total],
          ['Penerimaan bersih sewa', b.net_paid],
          ['Refund terverifikasi', b.verified_refunds],
          ['Sisa tagihan', b.outstanding],
          ['Dana perlu ditinjau', b.unresolved_received_funds],
          ['Kelebihan pembayaran', b.overpaid],
        ] as const
      ).map(([label, v]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd className="break-all">{rupiah(v)}</dd>
        </div>
      ))}
    </dl>
  );
}
function ReviewWarning() {
  return (
    <Feedback kind="notice">
      Dana review belum menjadi kredit sewa dan tidak menjamin stok tersedia.
      Refund tidak terjadi hanya karena booking dibatalkan. Keputusan dan
      transfer harus diverifikasi; jangan mencatat ulang uang yang sama.
    </Feedback>
  );
}
type Props = {
  identity: AdminIdentity;
  disabled: boolean;
  onLock: (locked: boolean) => void;
};

function Ledger({ identity, disabled, onLock }: Props) {
  const [filters, setFilters] = useState({ source: '', status: '', code: '' }),
    [cursor, setCursor] = useState<string | null>(null),
    [back, setBack] = useState<(string | null)[]>([]),
    [rows, setRows] = useState<Page<PaymentRecord> | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null),
    [detail, setDetail] = useState<PaymentDetail | null>(null),
    [detailBusy, setDetailBusy] = useState(false),
    [detailError, setDetailError] = useState(''),
    [events, setEvents] = useState<string | null>(null),
    [refunds, setRefunds] = useState<string | null>(null);
  const [lookup, setLookup] = useState<BookingBalance | null>(null),
    [lookupBusy, setLookupBusy] = useState(false),
    [lookupError, setLookupError] = useState(''),
    [command, setCommand] = useState<PaymentCommandContext | null>(null),
    [result, setResult] = useState('');
  const lookupRequest = useRef<{
    sequence: number;
    abort: AbortController | null;
  }>({ sequence: 0, abort: null });
  function open(c: PaymentCommandContext) {
    setCommand(c);
    onLock(true);
    setResult('');
  }
  function close() {
    setCommand(null);
    onLock(false);
  }
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setRows(null);
    setError('');
    const query = new URLSearchParams();
    if (filters.source) query.set('source', filters.source);
    if (filters.status) query.set('status', filters.status);
    if (filters.code) query.set('booking_code', filters.code);
    if (cursor) query.set('after', cursor);
    void client
      .list(query, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setRows(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(paymentAdminFailure(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [filters, cursor, revision]);
  useEffect(() => {
    if (!selected) return;
    const abort = new AbortController();
    setDetailBusy(true);
    setDetail(null);
    setDetailError('');
    void client
      .detail(selected, events, refunds, abort.signal)
      .then((v) => {
        if (!abort.signal.aborted) setDetail(v);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setDetailError(paymentAdminFailure(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setDetailBusy(false);
      });
    return () => abort.abort();
  }, [selected, events, refunds, revision]);
  useEffect(
    () => () => {
      lookupRequest.current.sequence++;
      lookupRequest.current.abort?.abort();
    },
    [],
  );
  function filter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (command || disabled) return;
    const f = new FormData(e.currentTarget);
    setFilters({
      source: String(f.get('source')),
      status: String(f.get('status')),
      code: String(f.get('booking_code')).trim(),
    });
    setCursor(null);
    setBack([]);
  }
  async function find(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (command || disabled) return;
    const code = String(new FormData(e.currentTarget).get('code')).trim(),
      abort = new AbortController(),
      seq = ++lookupRequest.current.sequence;
    lookupRequest.current.abort?.abort();
    lookupRequest.current.abort = abort;
    setLookup(null);
    setLookupError('');
    setLookupBusy(true);
    try {
      const value = await client.booking(code, abort.signal);
      if (seq === lookupRequest.current.sequence) setLookup(value);
    } catch (error) {
      if (seq === lookupRequest.current.sequence && !abort.signal.aborted)
        setLookupError(paymentAdminFailure(error));
    } finally {
      if (seq === lookupRequest.current.sequence) setLookupBusy(false);
    }
  }
  const blocked = disabled || !!command;
  return (
    <div className="space-y-6">
      {result && <Feedback kind="notice">{result}</Feedback>}
      <details className="admin-filter-disclosure admin-filter-controls">
        <summary className="admin-filter-toggle">
          <AdminIcon name="search" />
          Cari saldo booking
        </summary>
        <form
          onSubmit={find}
          className="admin-filter-panel grid max-w-xl items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto] [&>div]:my-0"
          aria-label="Cari saldo booking"
        >
          <TextField
            label="Kode booking"
            name="code"
            required
            maxLength={64}
            disabled={blocked || lookupBusy}
          />
          <Button
            type="submit"
            className="admin-compact-action"
            pending={lookupBusy}
            disabled={blocked}
          >
            Cari booking
          </Button>
        </form>
        {lookupError && <Feedback kind="error">{lookupError}</Feedback>}
        {lookup && (
          <div className="mt-5">
            <h3 className="break-all">{lookup.reservation.code}</h3>
            <BalanceView balance={lookup.balance} />
            <Button
              disabled={blocked}
              onClick={() =>
                open({
                  kind: 'RECEIPT',
                  reservationId: lookup.reservation.id,
                  code: lookup.reservation.code,
                })
              }
            >
              Catat penerimaan manual
            </Button>
          </div>
        )}
      </details>
      <section className={card}>
        <h2 className="mt-0">Daftar pembayaran</h2>
        <div className="admin-filter-bar my-3">
          <AdminRefreshButton
            label="Muat ulang ledger"
            disabled={blocked}
            pending={loading}
            onClick={() => setRevision((v) => v + 1)}
          />
          <details className="admin-filter-disclosure admin-filter-controls">
            <summary className="admin-filter-toggle">
              <AdminIcon name="filter" />
              Filter
            </summary>
            <form
              onSubmit={filter}
              aria-label="Filter pembayaran"
              className="admin-filter-panel grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,1fr))_auto] [&>div]:my-0"
            >
              <SelectField
                label="Sumber pembayaran"
                name="source"
                disabled={blocked}
              >
                <option value="">Semua sumber</option>
                <option value="MIDTRANS">Midtrans</option>
                <option value="MANUAL">Manual</option>
              </SelectField>
              <SelectField
                label="Status pembayaran"
                name="status"
                disabled={blocked}
              >
                <option value="">Semua status</option>
                {paymentStates.map((s) => (
                  <option key={s} value={s}>
                    {labels[s]}
                  </option>
                ))}
              </SelectField>
              <TextField
                label="Kode booking tepat"
                name="booking_code"
                maxLength={64}
                disabled={blocked}
              />
              <Button
                type="submit"
                disabled={blocked || loading}
                className="admin-compact-action justify-self-start xl:justify-self-end"
              >
                Terapkan filter
              </Button>
            </form>
          </details>
        </div>
        {loading && <p role="status">Memuat ledger pembayaran…</p>}
        {error && <Feedback kind="error">{error}</Feedback>}
        {error && (
          <Button disabled={disabled} onClick={() => setRevision((v) => v + 1)}>
            Coba muat ledger kembali
          </Button>
        )}
        {rows?.items.length === 0 && (
          <p className="py-2 text-sm text-text-muted">
            Tidak ada pembayaran yang cocok dengan filter ini.
          </p>
        )}
        {rows && (
          <>
            <AdminRecordTable
              label="Daftar pembayaran"
              columns={[
                'Booking',
                'Sumber dan jenis',
                'Status',
                'Jumlah',
                'Aksi',
              ]}
              rows={rows.items.map((p) => ({
                key: p.id,
                cells: [
                  <strong>{p.booking_code}</strong>,
                  <>
                    {p.source === 'MIDTRANS' ? 'Midtrans' : 'Manual'} · {p.kind}
                  </>,
                  labels[p.status],
                  <strong className="tabular-nums">{rupiah(p.amount)}</strong>,
                  <Button
                    variant="secondary"
                    disabled={blocked || detailBusy}
                    onClick={() => {
                      setSelected(p.id);
                      setEvents(null);
                      setRefunds(null);
                      setResult('');
                    }}
                  >
                    Detail pembayaran
                  </Button>,
                ],
              }))}
            />
            <div className="flex flex-wrap gap-3">
              {back.length > 0 && (
                <Button
                  variant="secondary"
                  disabled={blocked || loading}
                  onClick={() => {
                    setCursor(back.at(-1) ?? null);
                    setBack((v) => v.slice(0, -1));
                  }}
                >
                  Halaman sebelumnya
                </Button>
              )}
              {rows.next_cursor && (
                <Button
                  variant="secondary"
                  disabled={blocked || loading}
                  onClick={() => {
                    setBack((v) => [...v, cursor]);
                    setCursor(rows.next_cursor);
                  }}
                >
                  Halaman berikutnya
                </Button>
              )}
            </div>
          </>
        )}
      </section>
      {selected && (
        <section className={card} aria-label="Detail pembayaran">
          <h2 className="mt-0">Detail pembayaran</h2>
          {detailBusy && <p role="status">Memuat detail terverifikasi…</p>}
          {detailError && <Feedback kind="error">{detailError}</Feedback>}
          {detailError && (
            <Button
              disabled={disabled}
              onClick={() => setRevision((v) => v + 1)}
            >
              Muat ulang detail
            </Button>
          )}
          {detail && (
            <>
              <h3 className="break-all">{detail.reservation.code}</h3>
              <p className="text-sm text-text-muted">
                {periodLabel(detail.reservation)}
              </p>
              <p className="text-sm">
                Reservasi: {detail.reservation.status} · {detail.payment.source}{' '}
                · {labels[detail.payment.status]}
              </p>
              <p className="break-all text-xs">
                Referensi unik:{' '}
                {detail.payment.provider_order_id ??
                  detail.payment.reference ??
                  detail.payment.id}
              </p>
              <p className="break-all text-xs text-text-muted">
                ID catatan: {detail.payment.id}
              </p>
              <p className="text-sm">
                Nominal percobaan:{' '}
                <strong>{rupiah(detail.payment.amount)}</strong> · Metode:{' '}
                {detail.payment.method ?? 'Belum ditetapkan'}
              </p>
              <p className="text-xs text-text-muted">
                Dibuat: {when(detail.payment.created_at)}
                <br />
                Diterima: {when(detail.payment.received_at)}
                <br />
                Diverifikasi: {when(detail.payment.verified_at)}
              </p>
              {detail.payment.expires_at && (
                <p className="text-xs text-text-muted">
                  Batas pembayaran: {when(detail.payment.expires_at)}
                </p>
              )}
              {detail.payment.created_by && (
                <p className="break-all text-xs">
                  Operator pencatat: {detail.payment.created_by}
                </p>
              )}
              {detail.payment.receipt_reason && (
                <p className="text-sm">
                  Alasan: {detail.payment.receipt_reason}
                </p>
              )}
              <PaymentEvidence
                id={detail.payment.evidence_id}
                disabled={disabled}
              />
              <BalanceView balance={detail.balance} />
              {(detail.payment.status === 'PAID_NEEDS_REVIEW' ||
                BigInt(detail.balance.unresolved_received_funds) > 0n) && (
                <ReviewWarning />
              )}
              <div className="my-5 flex flex-wrap gap-3">
                <Button
                  disabled={blocked}
                  onClick={() =>
                    open({
                      kind: 'RECEIPT',
                      reservationId: detail.reservation.id,
                      code: detail.reservation.code,
                    })
                  }
                >
                  Catat penerimaan manual
                </Button>
                {identity.role === 'OWNER' &&
                  ['PAID', 'PAID_NEEDS_REVIEW'].includes(
                    detail.payment.status,
                  ) && (
                    <Button
                      variant="secondary"
                      disabled={blocked}
                      onClick={() =>
                        open({
                          kind: 'REFUND_REQUEST',
                          paymentId: detail.payment.id,
                          code: detail.reservation.code,
                        })
                      }
                    >
                      Catat rencana refund
                    </Button>
                  )}
              </div>
              {identity.role !== 'OWNER' && (
                <p className="text-sm text-text-muted">
                  Persetujuan refund dan penyelesaian kasus hanya tersedia untuk
                  Owner.
                </p>
              )}
              <h3>Riwayat refund</h3>
              {detail.refunds.items.length === 0 && (
                <p className="text-sm text-text-muted">
                  Belum ada refund tercatat.
                </p>
              )}
              <ul className="list-none space-y-3 p-0">
                {detail.refunds.items.map((f) => (
                  <li
                    key={f.id}
                    className="rounded-control border border-solid border-border p-4 text-sm"
                  >
                    <div className="flex flex-wrap justify-between gap-2">
                      <strong>{rupiah(f.amount)}</strong>
                      <span>
                        {f.source} ·{' '}
                        {f.status === 'VERIFIED'
                          ? 'Selesai terverifikasi'
                          : f.status === 'PENDING'
                            ? 'Menunggu bukti selesai'
                            : f.status}
                      </span>
                    </div>
                    <p className="break-all">
                      Referensi rencana: {f.reference ?? f.id}
                    </p>
                    {f.verification_reference && (
                      <p className="break-all">
                        Bukti selesai: {f.verification_reference}
                      </p>
                    )}
                    <PaymentEvidence
                      id={f.verification_evidence_id ?? f.evidence_id}
                      disabled={disabled}
                    />
                    <p>{f.reason}</p>
                    <p className="text-xs text-text-muted">
                      Selesai: {when(f.refunded_at)} · Verifikasi:{' '}
                      {when(f.verified_at)}
                    </p>
                    <p className="break-all text-xs">
                      Persetujuan: {f.approved_by}
                      {f.verified_by ? ' · Verifikator: ' + f.verified_by : ''}
                    </p>
                    {identity.role === 'OWNER' && f.status === 'PENDING' && (
                      <div className="flex flex-wrap gap-3">
                        <Button
                          disabled={blocked}
                          onClick={() =>
                            open({
                              kind: 'REFUND_VERIFY',
                              paymentId: detail.payment.id,
                              refundId: f.id,
                              source: f.source,
                              code: detail.reservation.code,
                            })
                          }
                        >
                          Verifikasi refund
                        </Button>
                        {f.source === 'MANUAL' ? (
                          <Button
                            variant="secondary"
                            disabled={blocked}
                            onClick={() =>
                              open({
                                kind: 'REFUND_CANCEL',
                                paymentId: detail.payment.id,
                                refundId: f.id,
                                code: detail.reservation.code,
                              })
                            }
                          >
                            Batalkan rencana manual
                          </Button>
                        ) : (
                          <p className="text-xs text-warning">
                            Refund provider tidak bisa dibatalkan secara lokal.
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-3">
                <Button
                  variant="secondary"
                  disabled={blocked || !detail.refunds.next_cursor}
                  onClick={() => setRefunds(detail.refunds.next_cursor)}
                >
                  Refund lebih lama
                </Button>
                <Button
                  variant="secondary"
                  disabled={blocked || !refunds}
                  onClick={() => setRefunds(null)}
                >
                  Refund terbaru
                </Button>
              </div>
              <h3 className="mt-7">Event pembayaran</h3>
              <p className="text-xs text-text-muted">
                Riwayat teredaksi, maksimal 50 event per halaman. Tidak
                menampilkan body webhook atau rahasia provider.
              </p>
              {detail.events.items.length === 0 && (
                <p className="text-sm text-text-muted">
                  Belum ada event tercatat.
                </p>
              )}
              <ol className="space-y-3 pl-5 text-sm">
                {detail.events.items.map((e) => (
                  <li key={e.id}>
                    <strong>
                      {e.source} · {e.outcome}
                    </strong>
                    <span className="block">
                      {e.reason_code}
                      {e.provider_status ? ' · ' + e.provider_status : ''}
                    </span>
                    <time className="text-xs text-text-muted">
                      {when(e.created_at)}
                    </time>
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap gap-3">
                <Button
                  variant="secondary"
                  disabled={blocked || !detail.events.next_cursor}
                  onClick={() => setEvents(detail.events.next_cursor)}
                >
                  Event lebih lama
                </Button>
                <Button
                  variant="secondary"
                  disabled={blocked || !events}
                  onClick={() => setEvents(null)}
                >
                  Event terbaru
                </Button>
              </div>
            </>
          )}
        </section>
      )}
      {command && (
        <PaymentCommand
          context={command}
          identity={identity}
          disabled={disabled}
          onClose={close}
          onRefresh={() => setRevision((v) => v + 1)}
          onDone={(id) => {
            close();
            setResult(
              'Perintah diterima dan dicatat dengan ID ' +
                id +
                '. Detail sedang dimuat ulang; kegagalan muat ulang tidak membatalkan perintah.',
            );
            setLookup(null);
            if (command.kind === 'RECEIPT') setSelected(id);
            setEvents(null);
            setRefunds(null);
            setRevision((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}

type CaseSummary = BookingBalance & Pick<ReviewCase, 'state' | 'state_token'>;
function Cases({ identity, disabled, onLock }: Props) {
  const [rows, setRows] = useState<Page<CaseSummary> | null>(null),
    [cursor, setCursor] = useState<string | null>(null),
    [back, setBack] = useState<(string | null)[]>([]),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [selected, setSelected] = useState<string | null>(null),
    [detail, setDetail] = useState<ReviewCase | null>(null),
    [detailBusy, setDetailBusy] = useState(false),
    [detailError, setDetailError] = useState(''),
    [command, setCommand] = useState<PaymentCommandContext | null>(null),
    [message, setMessage] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setRows(null);
    setLoading(true);
    setError('');
    void client
      .cases(cursor, abort.signal)
      .then((v) => {
        if (!abort.signal.aborted) setRows(v);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(paymentAdminFailure(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [cursor, revision]);
  useEffect(() => {
    if (!selected) return;
    const abort = new AbortController();
    setDetail(null);
    setDetailBusy(true);
    setDetailError('');
    void client
      .review(selected, abort.signal)
      .then((v) => {
        if (!abort.signal.aborted) setDetail(v);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setDetailError(paymentAdminFailure(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setDetailBusy(false);
      });
    return () => abort.abort();
  }, [selected, revision]);
  const blocked = disabled || !!command;
  return (
    <div className="space-y-6">
      <ReviewWarning />
      {message && <Feedback kind="notice">{message}</Feedback>}
      <section className={card}>
        <h2 className="mt-0">Kasus rekonsiliasi</h2>
        <p className="text-sm text-text-muted">
          Kasus terbuka dan terselesaikan tetap terlihat. Bukti baru dapat
          membuka kembali kasus.
        </p>
        {loading && <p role="status">Memuat kasus review…</p>}
        {error && <Feedback kind="error">{error}</Feedback>}
        {rows?.items.length === 0 && <p>Belum ada kasus review.</p>}
        <ul className="list-none space-y-3 p-0">
          {rows?.items.map((c) => (
            <li
              key={c.reservation.id}
              className="rounded-control border border-solid border-border p-4"
            >
              <strong className="break-all">{c.reservation.code}</strong>
              <p className="text-sm">
                {c.state === 'OPEN'
                  ? 'Perlu ditinjau'
                  : 'Terselesaikan sesuai bukti terakhir'}{' '}
                · {c.reservation.status}
              </p>
              <p className="text-sm">
                Dana review: {rupiah(c.balance.unresolved_received_funds)}
              </p>
              <Button
                variant="secondary"
                disabled={blocked || detailBusy}
                onClick={() => setSelected(c.reservation.id)}
              >
                Tinjau kasus
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            disabled={blocked || loading || back.length === 0}
            onClick={() => {
              setCursor(back.at(-1) ?? null);
              setBack((v) => v.slice(0, -1));
            }}
          >
            Kasus sebelumnya
          </Button>
          <Button
            variant="secondary"
            disabled={blocked || loading || !rows?.next_cursor}
            onClick={() => {
              setBack((v) => [...v, cursor]);
              setCursor(rows?.next_cursor ?? null);
            }}
          >
            Kasus berikutnya
          </Button>
          <AdminRefreshButton
            label="Muat ulang kasus"
            disabled={blocked || loading}
            onClick={() => setRevision((v) => v + 1)}
          />
        </div>
      </section>
      {selected && (
        <section className={card}>
          <h2 className="mt-0">Detail kasus</h2>
          {detailBusy && <p role="status">Memuat bukti kasus…</p>}
          {detailError && <Feedback kind="error">{detailError}</Feedback>}
          {detail && (
            <>
              <h3 className="break-all">{detail.reservation.code}</h3>
              <p className="text-sm text-text-muted">
                {periodLabel(detail.reservation)}
              </p>
              <p>
                {detail.state === 'OPEN'
                  ? 'Kasus terbuka'
                  : 'Kasus terselesaikan'}{' '}
                · {detail.reservation.status}
              </p>
              <BalanceView balance={detail.balance} />
              {detail.task && (
                <p className="text-sm">
                  Pemeriksaan pembayaran: {detail.task.state} ·{' '}
                  {detail.task.last_reason ?? 'Belum ada alasan'}
                </p>
              )}
              <h3>Pembayaran terkait</h3>
              <ul className="list-none space-y-2 p-0 text-sm">
                {detail.payments.map((p) => (
                  <li key={p.id} className="break-all">
                    {p.source} · {p.kind} · {p.status} · {rupiah(p.amount)}
                    <span className="block text-xs text-text-muted">
                      ID catatan: {p.id}
                    </span>
                  </li>
                ))}
              </ul>
              {detail.payments_truncated && (
                <p className="text-xs text-warning">
                  Ringkasan dibatasi 50 catatan. Gunakan ledger dengan filter
                  kode booking untuk riwayat lengkap.
                </p>
              )}
              {detail.latest_resolution && (
                <div className="my-4 rounded-control bg-surface-soft p-4 text-sm">
                  <h3>Keputusan terakhir</h3>
                  <p>
                    {detail.latest_resolution.action} ·{' '}
                    {when(detail.latest_resolution.created_at)}
                  </p>
                  <p>{detail.latest_resolution.reason}</p>
                  <p>Rujukan: {detail.latest_resolution.policy_reference}</p>
                  <p className="break-all">
                    Bukti: {detail.latest_resolution.reference} · Operator:{' '}
                    {detail.latest_resolution.actor_id}
                  </p>
                </div>
              )}
              <p className="text-sm text-warning">
                Selesaikan refund melalui ledger terlebih dahulu. Rebooking
                mempertahankan tanggal dan harga asli, serta selalu memeriksa
                stok kembali. Kebijakan yang belum disetujui dapat memblokir
                tindakan.
              </p>
              {detail.state === 'OPEN' && (
                <Button
                  disabled={blocked}
                  onClick={() => {
                    setCommand({
                      kind: 'REVIEW',
                      reservationId: detail.reservation.id,
                      token: detail.state_token,
                      code: detail.reservation.code,
                    });
                    onLock(true);
                  }}
                >
                  Buat keputusan review
                </Button>
              )}
            </>
          )}
        </section>
      )}
      {command && (
        <PaymentCommand
          context={command}
          identity={identity}
          disabled={disabled}
          onClose={() => {
            setCommand(null);
            onLock(false);
          }}
          onRefresh={() => setRevision((v) => v + 1)}
          onDone={(id) => {
            setCommand(null);
            onLock(false);
            setMessage(
              'Keputusan dicatat dengan ID ' +
                id +
                '. Bukti baru tetap dapat membuka kembali kasus.',
            );
            setRevision((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}
export function PaymentWorkspace() {
  const { state } = useAdminSession(),
    [tab, setTab] = useState<'ledger' | 'cases'>('ledger'),
    [locked, setLocked] = useState(false);
  if (state.kind !== 'ready') return null;
  const owner = state.identity.role === 'OWNER';
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3" aria-label="Bagian pembayaran">
        <Button
          variant={tab === 'ledger' ? 'primary' : 'secondary'}
          disabled={locked || state.validating}
          onClick={() => setTab('ledger')}
        >
          Ledger pembayaran
        </Button>
        {owner && (
          <Button
            variant={tab === 'cases' ? 'primary' : 'secondary'}
            disabled={locked || state.validating}
            onClick={() => setTab('cases')}
          >
            Review kasus
          </Button>
        )}
      </div>
      {tab === 'ledger' || !owner ? (
        <Ledger
          identity={state.identity}
          disabled={state.validating}
          onLock={setLocked}
        />
      ) : (
        <Cases
          identity={state.identity}
          disabled={state.validating}
          onLock={setLocked}
        />
      )}
    </div>
  );
}
