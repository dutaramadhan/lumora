'use client';
import { AdminPager, AdminRecordTable } from '../components/admin/record-table';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import { PrivateEvidence } from '../components/admin/private-evidence';
import {
  conditionLabels,
  ReturnCommandForm,
  returnLabels,
} from '../components/admin/return-command-form';
import {
  dateText,
  lastUsage,
  moneyText,
  ReservationStatus,
  timeText,
  todayJakarta,
} from '../components/admin/reservation-display';
import { Button, Feedback, StatusBadge } from '../components/ui/controls';
import {
  createReturnsClient,
  returnsFailure,
  type ReturnAction,
  type ReturnDetail,
  type ReturnUnit,
  type Settlement,
} from '../lib/api/returns-admin';
import type { AdminIdentity } from '../lib/api/admin';

const client = createReturnsClient();
type List = Awaited<ReturnType<typeof client.list>>;
function Pages({
  page,
  more,
  change,
  disabled,
}: {
  page: number;
  more: boolean;
  change: (page: number) => void;
  disabled: boolean;
}) {
  return (
    <nav
      aria-label="Halaman hasil"
      className="my-5 flex flex-wrap items-center gap-3"
    >
      <Button
        variant="secondary"
        onClick={() => change(page - 1)}
        disabled={disabled || page <= 1}
      >
        Sebelumnya
      </Button>
      <span>Halaman {page}</span>
      <Button
        variant="secondary"
        onClick={() => change(page + 1)}
        disabled={disabled || !more}
      >
        Berikutnya
      </Button>
    </nav>
  );
}
function ReturnsList({ disabled }: { disabled: boolean }) {
  const [page, setPage] = useState(1),
    [retry, setRetry] = useState(0),
    [view, setView] = useState<'all' | 'pending' | 'done'>('all');
  const [result, setResult] = useState<{
    page: number;
    retry: number;
    data: List | null;
  } | null>(null);
  useEffect(() => {
    const a = new AbortController();
    client
      .list(page, a.signal)
      .then((data) => {
        if (!a.signal.aborted) setResult({ page, retry, data });
      })
      .catch(() => {
        if (!a.signal.aborted) setResult({ page, retry, data: null });
      });
    return () => a.abort();
  }, [page, retry]);
  if (result?.page !== page || result.retry !== retry)
    return <Feedback kind="loading">Memuat daftar pengembalian…</Feedback>;
  if (!result.data)
    return (
      <Feedback kind="error">
        Daftar belum dapat dimuat.{' '}
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={() => setRetry((n) => n + 1)}
        >
          Coba lagi
        </Button>
      </Feedback>
    );
  const today = todayJakarta();
  const isOverdue = (row: List['items'][number]) =>
    row.returned < row.quantity && row.rental_end < today;
  const rows = result.data.items.filter(
    (row) =>
      view === 'all' ||
      (view === 'done'
        ? row.cleared === row.quantity
        : row.cleared < row.quantity),
  );
  rows.sort(
    (a, b) =>
      Number(isOverdue(b)) - Number(isOverdue(a)) ||
      b.returned - b.cleared - (a.returned - a.cleared),
  );
  return (
    <>
      <div
        className="flex flex-wrap items-center gap-2"
        aria-label="Status pengembalian di halaman ini"
      >
        {(
          [
            ['all', 'Semua'],
            ['pending', 'Belum tuntas'],
            ['done', 'Tuntas'],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            variant={view === id ? 'primary' : 'secondary'}
            aria-pressed={view === id}
            disabled={disabled}
            onClick={() => setView(id)}
          >
            {label}
          </Button>
        ))}
        <span className="px-2 text-xs text-text-muted">Halaman ini</span>
      </div>
      {rows.length === 0 && (
        <Feedback kind="empty">
          {view === 'all'
            ? 'Belum ada pengembalian dalam halaman ini.'
            : 'Tidak ada pengembalian dengan status ini pada halaman aktif.'}
        </Feedback>
      )}
      <AdminRecordTable
        label="Daftar pengembalian"
        columns={['Booking', 'Akhir pemakaian', 'Progres unit', 'Status']}
        rows={rows.map((r) => ({
          key: r.id,
          cells: [
            <h2>
              <Link href={'/admin/returns/' + r.id}>{r.code}</Link>
            </h2>,
            dateText(lastUsage(r.rental_end)),
            <>
              <strong>
                {r.returned}/{r.quantity} kembali
              </strong>
              <p>{r.cleared} lolos inspeksi atau perbaikan</p>
            </>,
            <>
              {isOverdue(r) && (
                <StatusBadge tone="danger">Terlambat</StatusBadge>
              )}{' '}
              <ReservationStatus status={r.status} />
            </>,
          ],
        }))}
      />
      <AdminPager
        label="Halaman pengembalian"
        page={page}
        more={result.data.more}
        disabled={disabled}
        onBack={() => setPage(page - 1)}
        onNext={() => setPage(page + 1)}
      />
    </>
  );
}

function unitLabel(u: ReturnUnit) {
  if (u.cleared)
    return u.condition === 'GOOD' && u.active
      ? 'Lolos pemeriksaan fisik'
      : 'Lolos pemeriksaan, unit diblokir';
  if (u.damage || (u.inspection && u.inspection.condition !== 'GOOD'))
    return 'Terblokir · perbaikan diperlukan';
  if (u.returned) return 'Kembali · menunggu inspeksi';
  if (u.handed) return 'Masih disewa';
  return 'Belum diserahkan';
}
function UnitCard({
  unit: u,
  disabled,
  open,
}: {
  unit: ReturnUnit;
  disabled: boolean;
  open: (action: ReturnAction) => void;
}) {
  const evidence = (id: string) => (
    <PrivateEvidence id={id} disabled={disabled} />
  );
  return (
    <article
      aria-label={u.code}
      className="min-w-0 rounded-card border border-solid border-border bg-surface p-5 wrap-anywhere"
    >
      <h3 className="mt-0">{u.code}</h3>
      <StatusBadge
        tone={
          u.cleared && u.active && u.condition === 'GOOD'
            ? 'success'
            : u.damage
              ? 'warning'
              : 'info'
        }
      >
        {unitLabel(u)}
      </StatusBadge>
      <dl className="grid gap-2">
        <div>
          <dt>Diserahkan</dt>
          <dd className="m-0">{timeText(u.handed, 'medium')}</dd>
        </div>
        <div>
          <dt>Kembali</dt>
          <dd className="m-0">{timeText(u.returned, 'medium')}</dd>
        </div>
        <div>
          <dt>Lolos pemeriksaan</dt>
          <dd className="m-0">{timeText(u.cleared, 'medium')}</dd>
        </div>
      </dl>
      {u.receipt && (
        <div>
          <h4>Penerimaan</h4>
          <p>
            Penerima {u.receipt.receiver} · {u.receipt.reason}
          </p>
          <p>
            Operator {u.receipt.actor} · {timeText(u.receipt.recorded)}
          </p>
          {evidence(u.receipt.evidence)}
        </div>
      )}
      {u.inspection && (
        <div>
          <h4>Hasil inspeksi</h4>
          <p>
            {conditionLabels[u.inspection.condition]} · {u.inspection.notes}
          </p>
          <p>
            Inspektor {u.inspection.actor} · {timeText(u.inspection.at)}
          </p>
          {evidence(u.inspection.evidence)}
        </div>
      )}
      {u.damage && (
        <div>
          <h4>Kerusakan</h4>
          <p>{u.damage.description}</p>
          <p>Estimasi {moneyText(u.damage.estimate)}</p>
          {u.damage.review ? (
            <>
              <p>
                Biaya final {moneyText(u.damage.review.final)} ·{' '}
                {u.damage.review.reason}
              </p>
              <p>
                Peninjau {u.damage.review.actor} ·{' '}
                {timeText(u.damage.review.at)}
              </p>
              {evidence(u.damage.review.evidence)}
            </>
          ) : (
            <p>Biaya final menunggu peninjauan.</p>
          )}
          {u.damage.repair ? (
            <>
              <p>
                Perbaikan ditutup {timeText(u.damage.repair.at)} ·{' '}
                {u.damage.repair.reason}
              </p>
              <p>Operator {u.damage.repair.actor}</p>
              {evidence(u.damage.repair.evidence)}
            </>
          ) : (
            <p>Perbaikan belum ditutup.</p>
          )}
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {u.state === 'HANDED_OVER' && (
          <Button disabled={disabled} onClick={() => open('receive')}>
            {returnLabels.receive}
          </Button>
        )}
        {u.state === 'RETURNED_PENDING_INSPECTION' && !u.inspection && (
          <Button disabled={disabled} onClick={() => open('inspect')}>
            {returnLabels.inspect}
          </Button>
        )}
        {u.damage && !u.damage.review && (
          <Button disabled={disabled} onClick={() => open('review-damage')}>
            {returnLabels['review-damage']}
          </Button>
        )}
        {u.state === 'RETURNED_PENDING_INSPECTION' &&
          u.damage &&
          !u.damage.repair && (
            <Button
              variant="secondary"
              disabled={disabled}
              onClick={() => open('close-repair')}
            >
              {returnLabels['close-repair']}
            </Button>
          )}
      </div>
    </article>
  );
}
function Ledger({
  deposit: d,
  detail,
  disabled,
  open,
  setPage,
}: {
  deposit: Settlement;
  detail: ReturnDetail;
  disabled: boolean;
  open: (action: ReturnAction) => void;
  setPage: (page: number) => void;
}) {
  const l = d.ledger;
  const pendingReview = detail.units.some((u) => u.damage && !u.damage.review);
  const eligible = d.inspectionComplete && !pendingReview;
  const rows: [string, string | null][] = [
    ['Deposit sesuai reservasi', l.expected_amount],
    ['Diterima aktual', l.collected],
    ['Digunakan', l.used],
    ['Dikembalikan', l.refunded],
    ['Masih dipegang', l.held],
    ['Biaya kerusakan final', d.assessed],
    ['Lebih dari deposit diterima', d.excess],
    ['Pembayaran kerusakan diterima', d.received],
    ['Sisa biaya kerusakan', d.outstanding],
  ];
  return (
    <section
      aria-label="Ledger deposit"
      className="my-6 rounded-card border border-solid border-border bg-surface p-5"
    >
      <h2 className="mt-0">Deposit dan biaya kerusakan</h2>
      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map(([label, amount]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="m-0 font-semibold wrap-anywhere">
              {amount === null ? 'Belum dinilai' : moneyText(amount)}
            </dd>
          </div>
        ))}
      </dl>
      {d.assessment && (
        <div className="my-4 wrap-anywhere">
          <h3>Penilaian tercatat</h3>
          <p>
            {d.assessment.reference} · {d.assessment.policy}
          </p>
          <PrivateEvidence id={d.assessment.evidence} disabled={disabled} />
        </div>
      )}
      {!d.inspectionComplete && (
        <Feedback kind="notice">
          Selesaikan inspeksi semua unit sebelum menyelesaikan deposit.
        </Feedback>
      )}
      {d.inspectionComplete && pendingReview && (
        <Feedback kind="notice">
          Tetapkan biaya final setiap unit yang rusak sebelum menyelesaikan
          deposit.
        </Feedback>
      )}
      <div className="my-4 flex flex-wrap gap-3">
        <Button
          disabled={
            disabled || !eligible || Boolean(d.assessment && l.held === '0')
          }
          onClick={() => open('settle')}
        >
          {returnLabels.settle}
        </Button>
        {d.assessment &&
          d.outstanding !== null &&
          BigInt(d.outstanding) > 0n && (
            <Button
              variant="secondary"
              disabled={disabled || !eligible}
              onClick={() => open('damage-receipts')}
            >
              {returnLabels['damage-receipts']}
            </Button>
          )}
      </div>
      <h3>Riwayat pergerakan deposit</h3>
      {d.history.items.length === 0 && (
        <p>Belum ada pergerakan deposit pada halaman ini.</p>
      )}
      <ol className="grid gap-3 p-0 [list-style:none]">
        {d.history.items.map((e) => (
          <li
            key={e.id}
            className="rounded-card border border-solid border-border p-4 wrap-anywhere"
          >
            <p className="m-0 font-semibold">
              {
                {
                  COLLECTED: 'Diterima',
                  USED: 'Digunakan',
                  REFUNDED: 'Dikembalikan',
                }[e.movement_type]
              }{' '}
              · {moneyText(e.amount)}
            </p>
            <p>
              {timeText(e.occurred_at, 'medium')} · {e.reference}
            </p>
            <p>
              {e.reason} · Operator {e.actor_id}
            </p>
            <PrivateEvidence id={e.evidence_id} disabled={disabled} />
          </li>
        ))}
      </ol>
      <Pages
        page={d.history.page}
        more={d.history.has_more}
        change={setPage}
        disabled={disabled}
      />
    </section>
  );
}
function ReturnsRecord({
  id,
  identity,
  disabled,
}: {
  id: string;
  identity: AdminIdentity;
  disabled: boolean;
}) {
  const [page, setPage] = useState(1),
    [revision, setRevision] = useState(0),
    [notice, setNotice] = useState('');
  const [result, setResult] = useState<{
    page: number;
    revision: number;
    data: [ReturnDetail, Settlement] | null;
    error?: unknown;
  } | null>(null);
  const [command, setCommand] = useState<{
    action: ReturnAction;
    unit: ReturnUnit | null;
  } | null>(null);
  useEffect(() => {
    const a = new AbortController();
    Promise.all([
      client.detail(id, a.signal),
      client.settlement(id, page, a.signal),
    ])
      .then((data) => {
        if (!a.signal.aborted) setResult({ page, revision, data });
      })
      .catch((error) => {
        if (!a.signal.aborted) setResult({ page, revision, data: null, error });
      });
    return () => a.abort();
  }, [id, page, revision]);
  const refresh = (message = '') => {
    setCommand(null);
    setNotice(message);
    setRevision((n) => n + 1);
  };
  const open = (action: ReturnAction, unit: ReturnUnit | null = null) => {
    setNotice('');
    setCommand({ action, unit });
  };
  return (
    <>
      <p>
        <Link href="/admin/returns">Kembali ke daftar</Link>
        {' · '}
        <Link href={`/admin/reservations/${id}`}>Detail reservasi</Link>
      </p>
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      {result?.page !== page || result.revision !== revision ? (
        <Feedback kind="loading">Memuat pengembalian dan ledger…</Feedback>
      ) : !result.data ? (
        <Feedback kind="error">
          Detail belum dapat dimuat. {returnsFailure(result.error)}{' '}
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => refresh()}
          >
            Coba lagi
          </Button>
        </Feedback>
      ) : (
        (() => {
          const [detail, deposit] = result.data;
          return (
            <>
              <div className="my-5">
                <h2>{detail.reservation.code}</h2>
                <ReservationStatus status={detail.reservation.status} />
                <p>
                  {detail.units.filter((u) => u.returned).length} dari{' '}
                  {detail.reservation.quantity} unit kembali · Hari terakhir
                  pemakaian {dateText(lastUsage(detail.reservation.rental_end))}
                </p>
                <p>
                  Unit yang belum lolos inspeksi belum bisa diserahkan lagi.
                </p>
                <Button
                  variant="secondary"
                  disabled={disabled || !!command}
                  onClick={() => refresh()}
                >
                  Muat data terbaru
                </Button>
                {detail.reservation.status === 'RETURNED' && (
                  <Button
                    className="ms-2 mt-2"
                    disabled={
                      disabled || !!command || !deposit.inspectionComplete
                    }
                    onClick={() => open('complete')}
                  >
                    {returnLabels.complete}
                  </Button>
                )}
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                {detail.units.map((unit) => (
                  <UnitCard
                    key={unit.id}
                    unit={unit}
                    disabled={disabled || !!command}
                    open={(a) => open(a, unit)}
                  />
                ))}
              </div>
              {command && (
                <ReturnCommandForm
                  key={command.action + (command.unit?.id ?? '')}
                  {...command}
                  detail={detail}
                  deposit={deposit}
                  identity={identity}
                  disabled={disabled}
                  onClose={() => refresh()}
                  onDone={() => refresh('Perubahan tersimpan.')}
                  onStale={() =>
                    refresh(
                      'Data berubah. Periksa versi terbaru sebelum mencatat kembali.',
                    )
                  }
                />
              )}
              <Ledger
                deposit={deposit}
                detail={detail}
                disabled={disabled || !!command}
                open={open}
                setPage={setPage}
              />
            </>
          );
        })()
      )}
    </>
  );
}
export function ReturnsWorkspace({ id }: { id?: string }) {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return id ? (
    <ReturnsRecord
      key={id}
      id={id}
      identity={state.identity}
      disabled={state.validating}
    />
  ) : (
    <ReturnsList disabled={state.validating} />
  );
}
