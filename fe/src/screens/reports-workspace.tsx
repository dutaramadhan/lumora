'use client';

import { AdminRefreshButton } from '../components/admin/admin-icon';

import { AdminPager, AdminRecordTable } from '../components/admin/record-table';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import {
  periodText,
  moneyText,
  ReservationStatus,
  todayJakarta,
} from '../components/admin/reservation-display';
import { Button, Feedback, TextField } from '../components/ui/controls';
import { usagePeriod } from '../lib/availability-period';
import {
  balanceFields,
  cashFields,
  createReportsClient,
} from '../lib/api/reports-admin';

const client = createReportsClient();
const card =
  'min-w-0 rounded-card border border-solid border-border bg-surface p-5 wrap-anywhere';
const totalsClass = 'grid gap-4 sm:grid-cols-2 xl:grid-cols-3';
const formatCount = (value: string) =>
  new Intl.NumberFormat('id-ID').format(BigInt(value));
type Summary = Awaited<ReturnType<typeof client.summary>>;
type Outstanding = Awaited<ReturnType<typeof client.outstanding>>;
type Result<T> = { key: string; data: T | null };
function BalanceGrid({ data }: { data: Summary['current'] }) {
  return (
    <dl className={totalsClass}>
      {(Object.keys(balanceFields) as (keyof typeof balanceFields)[]).map(
        (key) => (
          <div key={key}>
            <dt>{balanceFields[key]}</dt>
            <dd className="m-0 font-semibold wrap-anywhere">
              {key.endsWith('_attempts')
                ? formatCount(data[key])
                : moneyText(data[key])}
            </dd>
          </div>
        ),
      )}
    </dl>
  );
}
function CashSection({ disabled }: { disabled: boolean }) {
  const [today] = useState(todayJakarta);
  const [period, setPeriod] = useState(() =>
    usagePeriod({
      mode: 'range',
      start: today.slice(0, 7) + '-01',
      last: today,
      quantity: '1',
    }),
  );
  const [revision, reload] = useState(0),
    [error, setError] = useState('');
  const [result, setResult] = useState<Result<Summary> | null>(null);
  const { start, end } = period,
    key = JSON.stringify([start, end, revision]);
  useEffect(() => {
    const a = new AbortController();
    client
      .summary(start, end, a.signal)
      .then((data) => {
        if (!a.signal.aborted) setResult({ key, data });
      })
      .catch(() => {
        if (!a.signal.aborted) setResult({ key, data: null });
      });
    return () => a.abort();
  }, [start, end, key]);
  const current = result?.key === key ? result : null;
  return (
    <>
      <form
        aria-label="Periode laporan"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          try {
            setPeriod(
              usagePeriod({
                mode: 'range',
                start: String(form.get('start')),
                last: String(form.get('last')),
                quantity: '1',
              }),
            );
            setError('');
            reload((n) => n + 1);
          } catch {
            setError(
              'Isi rentang tanggal yang valid. Tanggal akhir harus sama dengan atau setelah tanggal awal.',
            );
          }
        }}
      >
        <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
          <div className="grid max-w-3xl gap-x-4 sm:grid-cols-2">
            <TextField
              label="Dari tanggal (WIB)"
              type="date"
              name="start"
              defaultValue={today.slice(0, 7) + '-01'}
              required
            />
            <TextField
              label="Sampai tanggal (WIB)"
              type="date"
              name="last"
              defaultValue={today}
              required
            />
          </div>
          <Button type="submit">Tampilkan laporan</Button>
        </fieldset>
      </form>
      {error && <Feedback kind="error">{error}</Feedback>}
      {!current ? (
        <Feedback kind="loading">Memuat laporan kas…</Feedback>
      ) : !current.data ? (
        <Feedback kind="error">
          Ringkasan kas belum dapat dimuat.{' '}
          <AdminRefreshButton
            label="Muat ulang ringkasan"
            disabled={disabled}
            onClick={() => reload((n) => n + 1)}
          />
        </Feedback>
      ) : (
        <>
          <section aria-label="Kas periode" className={card + ' my-5'}>
            <h2 className="mt-0">Surplus kas operasional</h2>
            <p>{periodText(start, end)} · WIB</p>
            <p className="text-3xl font-semibold wrap-anywhere">
              {moneyText(current.data.cash.operational_cash_surplus)}
            </p>
            <p className="text-sm text-text-muted">
              Kas sewa bersih dan pembayaran kerusakan, dikurangi pengeluaran.
            </p>
            <details>
              <summary className="cursor-pointer py-2 text-sm font-semibold">
                Rincian arus kas
              </summary>
              <dl className={totalsClass}>
                {(Object.keys(cashFields) as (keyof typeof cashFields)[]).map(
                  (k) => (
                    <div key={k}>
                      <dt>{cashFields[k]}</dt>
                      <dd className="m-0 font-semibold wrap-anywhere">
                        {moneyText(current.data!.cash[k])}
                      </dd>
                    </div>
                  ),
                )}
              </dl>
            </details>
            <div className="flex flex-wrap gap-4">
              <Link href="/admin/payments">Buka pembayaran</Link>
              <Link href="/admin/expenses">Buka pengeluaran</Link>
              <Link href="/admin/returns">Buka deposit dan kerusakan</Link>
            </div>
          </section>
          <section aria-label="Saldo saat ini" className={card + ' my-5'}>
            <h2 className="mt-0">Saldo dan kewajiban saat ini</h2>
            <p>
              Saldo ini diambil saat laporan dimuat. Filter tanggal berlaku
              untuk arus kas periode.
            </p>
            <BalanceGrid data={current.data.current} />
          </section>
        </>
      )}
    </>
  );
}
function OutstandingSection({ disabled }: { disabled: boolean }) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]),
    [revision, reload] = useState(0);
  const [result, setResult] = useState<Result<Outstanding> | null>(null);
  const after = cursors.at(-1) ?? null,
    key = JSON.stringify([after, revision]);
  useEffect(() => {
    const a = new AbortController();
    client
      .outstanding(after, a.signal)
      .then((data) => {
        if (!a.signal.aborted) setResult({ key, data });
      })
      .catch(() => {
        if (!a.signal.aborted) setResult({ key, data: null });
      });
    return () => a.abort();
  }, [after, key]);
  const current = result?.key === key ? result : null;
  return (
    <section aria-label="Saldo per reservasi" className="my-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Saldo per reservasi</h2>
        <AdminRefreshButton
          label="Muat ulang saldo"
          disabled={disabled}
          onClick={() => {
            setCursors([null]);
            reload((n) => n + 1);
          }}
        />
      </div>
      {!current ? (
        <Feedback kind="loading">Memuat saldo per reservasi…</Feedback>
      ) : !current.data ? (
        <Feedback kind="error">
          Saldo per reservasi belum dapat dimuat.
        </Feedback>
      ) : (
        <>
          {current.data.items.length === 0 && (
            <Feedback kind="empty">
              Tidak ada reservasi dengan saldo atau pembayaran yang perlu
              diperiksa pada halaman ini.
            </Feedback>
          )}
          <AdminRecordTable
            label="Saldo per reservasi"
            columns={['Booking', 'Status', 'Tagihan sewa', 'Rincian saldo']}
            rows={current.data.items.map((row) => ({
              key: row.id,
              cells: [
                <Link href={`/admin/reservations/${row.id}`}>{row.code}</Link>,
                <ReservationStatus status={row.status} />,
                <strong>{moneyText(row.balances.rental_outstanding)}</strong>,
                <details>
                  <summary className="cursor-pointer text-sm font-semibold">
                    Lihat rincian saldo
                  </summary>
                  <BalanceGrid data={row.balances} />
                </details>,
              ],
            }))}
          />
          <AdminPager
            label="Halaman saldo"
            page={cursors.length}
            more={Boolean(current.data.next)}
            disabled={disabled}
            onBack={() => setCursors((v) => v.slice(0, -1))}
            onNext={() => setCursors((v) => [...v, current.data!.next])}
          />
        </>
      )}
    </section>
  );
}
export function ReportsWorkspace() {
  const { state } = useAdminSession();
  if (state.kind !== 'ready' || state.identity.role !== 'OWNER') return null;
  return (
    <div key={state.generation}>
      <CashSection disabled={state.validating} />
      <OutstandingSection disabled={state.validating} />
    </div>
  );
}
