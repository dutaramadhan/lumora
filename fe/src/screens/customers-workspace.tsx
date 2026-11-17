'use client';

import { AdminIcon } from '../components/admin/admin-icon';

import { AdminPager, AdminRecordTable } from '../components/admin/record-table';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import {
  periodText,
  ReservationStatus,
} from '../components/admin/reservation-display';
import { Button, Feedback, TextField } from '../components/ui/controls';
import { AdminApiError } from '../lib/api/admin';
import {
  createCustomersAdminClient,
  type CustomerSearch,
} from '../lib/api/customers-admin';

const client = createCustomersAdminClient();
const empty = { name: '', whatsapp: '' };
const isPhone = (query: string) => /^\+?[0-9()\s-]+$/.test(query);
const card =
  'min-w-0 rounded-card border border-solid border-border bg-surface p-5 wrap-anywhere';
type CustomerPage = Awaited<ReturnType<typeof client.list>>;
type HistoryPage = Awaited<ReturnType<typeof client.history>>;
type Result =
  | { request: string; data: CustomerPage | HistoryPage; error?: never }
  | { request: string; data?: never; error: unknown };

function Contact({ profile }: { profile: CustomerPage['items'][number] }) {
  return (
    <dl className="grid gap-3">
      <div>
        <dt className="text-sm text-text-muted">WhatsApp</dt>
        <dd className="m-0" dir="ltr">
          {profile.whatsapp}
        </dd>
      </div>
      <div>
        <dt className="text-sm text-text-muted">Email</dt>
        <dd className="m-0">{profile.email ?? 'Tidak dicantumkan'}</dd>
      </div>
    </dl>
  );
}
function Directory({ id, disabled }: { id?: string; disabled: boolean }) {
  const [filters, setFilters] = useState<CustomerSearch>(empty);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), [disabled]);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, reload] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const after = cursors.at(-1) ?? null;
  const request = JSON.stringify([id, filters, after, revision]);
  useEffect(() => {
    const controller = new AbortController();
    const load = id
      ? client.history(id, after, controller.signal)
      : client.list(filters, after, controller.signal);
    load
      .then((data) => {
        if (!controller.signal.aborted) setResult({ request, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ request, error });
      });
    return () => controller.abort();
  }, [id, filters, after, request]);
  const current = result?.request === request ? result : null;
  const apply = (filters: CustomerSearch) => {
    clearTimeout(timer.current);
    setFilters(filters);
    setCursors([null]);
    reload((n) => n + 1);
  };
  return (
    <>
      {id ? (
        <p>
          <Link href="/admin/customers">Kembali ke daftar pelanggan</Link>
        </p>
      ) : (
        <form
          aria-label="Cari pelanggan"
          className="my-3 max-w-lg"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            const query = String(
              new FormData(e.currentTarget).get('search') ?? '',
            ).trim();
            apply(
              isPhone(query)
                ? { name: '', whatsapp: query }
                : { name: query, whatsapp: '' },
            );
          }}
          onReset={() => apply(empty)}
        >
          <fieldset
            disabled={disabled}
            className="admin-search-toolbar admin-customer-search m-0 min-w-0 border-0 p-0"
          >
            <TextField
              label="Nama atau nomor WhatsApp"
              placeholder="Nama atau nomor WhatsApp"
              name="search"
              type="search"
              onChange={(event) => {
                clearTimeout(timer.current);
                const name = event.target.value.trim();
                if (!name && (filters.name || filters.whatsapp)) {
                  apply(empty);
                } else if (name.length >= 2 && !isPhone(name)) {
                  timer.current = setTimeout(
                    () => apply({ name, whatsapp: '' }),
                    350,
                  );
                }
              }}
              maxLength={150}
            />
            <Button
              type="submit"
              variant="secondary"
              className="admin-compact-action admin-icon-action"
              aria-label="Cari pelanggan"
              title="Cari pelanggan"
            >
              <AdminIcon name="search" />
            </Button>
            <Button
              type="reset"
              variant="secondary"
              className="admin-compact-action admin-icon-action"
              aria-label="Reset pencarian"
              title="Reset pencarian"
            >
              <AdminIcon name="close" />
            </Button>
          </fieldset>
        </form>
      )}
      {!current ? (
        <Feedback kind="loading">
          Memuat {id ? 'riwayat pelanggan' : 'daftar pelanggan'}…
        </Feedback>
      ) : !current.data ? (
        <Feedback kind="error">
          <p>
            {current.error instanceof AdminApiError &&
            [401, 403].includes(current.error.status)
              ? 'Sesi atau izin akses pelanggan berubah.'
              : current.error instanceof AdminApiError &&
                  current.error.status === 404
                ? 'Pelanggan tidak ditemukan.'
                : current.error instanceof AdminApiError &&
                    current.error.status === 400
                  ? 'Periksa format nomor WhatsApp atau mulai kembali dari halaman pertama.'
                  : 'Data pelanggan belum dapat dimuat.'}
          </p>
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => {
              if (after) setCursors([null]);
              reload((n) => n + 1);
            }}
          >
            Coba lagi
          </Button>
        </Feedback>
      ) : (
        <>
          {'profile' in current.data && (
            <article className={card + ' my-5'}>
              <h2 className="mt-0">{current.data.profile.name}</h2>
              <Contact profile={current.data.profile} />
            </article>
          )}
          {id && <h2>Riwayat reservasi</h2>}
          {current.data.items.length === 0 && (
            <Feedback kind="empty">
              {id
                ? 'Belum ada reservasi untuk pelanggan ini.'
                : 'Tidak ada pelanggan pada hasil pencarian.'}
            </Feedback>
          )}
          {'profile' in current.data ? (
            <AdminRecordTable
              label="Riwayat reservasi"
              columns={['Booking', 'Pemakaian', 'Status']}
              rows={current.data.items.map((item) => ({
                key: item.id,
                cells: [
                  <Link href={`/admin/reservations/${item.id}`}>
                    {item.code}
                  </Link>,
                  <>
                    {periodText(item.start, item.end)} · {item.quantity} unit ·{' '}
                    {item.method === 'PICKUP' ? 'Pickup' : 'Diantar'}
                  </>,
                  <ReservationStatus status={item.status} />,
                ],
              }))}
            />
          ) : (
            <AdminRecordTable
              label="Daftar pelanggan"
              columns={['Nama', 'WhatsApp', 'Email']}
              rows={current.data.items.map((item) => ({
                key: item.id,
                cells: [
                  <Link
                    className="font-semibold"
                    href={`/admin/customers/${item.id}`}
                  >
                    {item.name}
                  </Link>,
                  <span dir="ltr">{item.whatsapp}</span>,
                  item.email ?? 'Tidak dicantumkan',
                ],
              }))}
            />
          )}
          <AdminPager
            label="Halaman pelanggan"
            page={cursors.length}
            more={Boolean(current.data.next)}
            disabled={disabled}
            onBack={() => setCursors((values) => values.slice(0, -1))}
            onNext={() =>
              setCursors((values) => [...values, current.data!.next])
            }
          />
        </>
      )}
    </>
  );
}
export function CustomersWorkspace({ id }: { id?: string }) {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return (
    <Directory
      key={state.generation + '/' + (id ?? 'list')}
      {...(id ? { id } : {})}
      disabled={state.validating}
    />
  );
}
