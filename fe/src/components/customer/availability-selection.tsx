'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, TextField } from '../ui/controls';
import { ActionLink } from './action-link';
import { ApiError } from '../../lib/api/client';
import type { PublicPackage } from '../../lib/api/public-catalog';
import {
  createAvailabilityClient,
  type AvailabilityResult,
} from '../../lib/api/availability';
import {
  usagePeriod,
  UsageError,
  type UsageSelection,
} from '../../lib/availability-period';

const client = createAvailabilityClient();
const resultTones = {
  neutral: 'text-text-muted border-border bg-surface-soft',
  success: 'text-success border-success bg-surface-soft',
  warning: 'text-warning border-warning bg-surface-soft',
  danger: 'text-danger border-danger bg-surface',
} as const;
type State =
  | { kind: 'initial' | 'stale' | 'loading' }
  | { kind: 'ready'; result: AvailabilityResult }
  | { kind: 'error'; message: string };
function failure(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 409)
      return 'Ketersediaan berubah. Pilihan Anda tetap tersimpan. Periksa ulang sebelum melanjutkan.';
    if (error.status === 400)
      return 'Tanggal atau jumlah unit belum sesuai ketentuan. Sesuaikan pilihan, lalu periksa ulang.';
    if (error.status === 503)
      return 'Pengecekan ketersediaan belum dibuka karena ketentuan operasional belum lengkap. Silakan coba lagi nanti.';
    if (error.status === 404)
      return 'Informasi ketersediaan produk belum tersedia. Silakan coba lagi nanti.';
  }
  return 'Ketersediaan belum dapat diperiksa. Periksa koneksi Anda, lalu coba lagi.';
}
export function AvailabilitySelection({
  placement,
  selectedPackage = null,
}: {
  placement: 'home' | 'product';
  selectedPackage?: PublicPackage | null;
}) {
  const productPage = placement === 'product';
  const id = useId(),
    form = useRef<HTMLFormElement>(null);
  const [selection, setSelection] = useState<UsageSelection>({
    mode: 'single',
    start: '',
    last: '',
    quantity: '1',
  });
  const [state, setState] = useState<State>({ kind: 'initial' });
  const [error, setError] = useState<UsageError | null>(null);
  const current = useRef<{ sequence: number; abort: AbortController | null }>({
    sequence: 0,
    abort: null,
  });
  function invalidate() {
    current.current.abort?.abort();
    current.current.sequence++;
    setState((previous) =>
      previous.kind === 'initial' ? previous : { kind: 'stale' },
    );
    setError(null);
  }
  function change(patch: Partial<UsageSelection>) {
    invalidate();
    setSelection((previous) => ({ ...previous, ...patch }));
  }
  useEffect(() => {
    const request = current.current;
    const hide = () => {
      if (document.hidden) {
        request.abort?.abort();
        request.sequence++;
        setState((previous) =>
          previous.kind === 'initial' ? previous : { kind: 'stale' },
        );
      }
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      request.abort?.abort();
      request.sequence++;
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    current.current.abort?.abort();
    const sequence = ++current.current.sequence;
    let requested;
    try {
      requested = usagePeriod(selection);
    } catch (error) {
      if (error instanceof UsageError) {
        setError(error);
        setState({ kind: 'initial' });
        form.current
          ?.querySelector<HTMLElement>(`#${CSS.escape(`${id}-${error.field}`)}`)
          ?.focus();
      }
      return;
    }
    const abort = new AbortController();
    current.current.abort = abort;
    setError(null);
    setState({ kind: 'loading' });
    try {
      const result = await client.check(requested, abort.signal);
      if (!abort.signal.aborted && sequence === current.current.sequence)
        setState({ kind: 'ready', result });
    } catch (error) {
      if (!abort.signal.aborted && sequence === current.current.sequence)
        setState({ kind: 'error', message: failure(error) });
    }
  }
  let duration: number | null = null;
  try {
    duration = usagePeriod(selection).days;
  } catch {
    /* Incomplete input is explained on submit. */
  }
  let message =
    'Pilih tanggal pemakaian dan jumlah unit untuk melihat ketersediaan.';
  let tone: keyof typeof resultTones = 'neutral';
  if (state.kind === 'stale')
    message =
      'Pilihan berubah atau halaman ditinggalkan. Periksa ulang untuk mendapat hasil terbaru.';
  if (state.kind === 'loading') message = 'Memeriksa ketersediaan…';
  if (state.kind === 'error') {
    message = state.message;
    tone = 'danger';
  }
  if (state.kind === 'ready') {
    const result = state.result;
    tone = result.can_fulfill ? 'success' : 'warning';
    message =
      result.available_quantity === 0
        ? 'Belum ada unit tersedia untuk periode ini. Coba tanggal lain.'
        : `${result.available_quantity} unit tersedia untuk periode ini. ${result.can_fulfill ? 'Jumlah pilihan Anda dapat dipenuhi saat pengecekan.' : `Pilihan ${result.requested_quantity} unit belum terpenuhi. Kurangi jumlah atau pilih tanggal lain.`}`;
  }
  return (
    <section
      id="pemesanan"
      tabIndex={-1}
      className={
        !productPage
          ? 'editorial-booking editorial-container'
          : 'min-w-0 scroll-mt-4 lg:col-start-2 lg:row-start-1 lg:row-span-2'
      }
    >
      <div
        className={
          !productPage
            ? 'editorial-booking-panel'
            : 'rounded-card border border-solid border-border bg-surface p-5 md:p-7'
        }
      >
        {!productPage && (
          <p className="text-xs uppercase tracking-[0.16em] font-semibold text-primary">
            Rencanakan sewa
          </p>
        )}
        <h2
          id={`${id}-heading`}
          className="text-3xl md:text-4xl font-medium mt-0 mb-6"
        >
          Cek tanggal acara Anda
        </h2>
        <form
          ref={form}
          aria-labelledby={`${id}-heading`}
          aria-describedby={`${id}-help`}
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          {productPage && selectedPackage && (
            <p className="mt-0 text-sm">
              Paket dipilih <strong>{selectedPackage.name}</strong>
            </p>
          )}
          <fieldset className="m-0 p-0 border-0 min-w-0">
            <legend className="text-sm font-semibold mb-2">
              Lama pemakaian
            </legend>
            <div className="flex flex-wrap gap-3 text-sm">
              {(
                [
                  ['single', 'Satu hari'],
                  ['range', 'Beberapa hari'],
                ] as const
              ).map(([mode, label]) => (
                <label
                  key={mode}
                  className="flex gap-2 items-center min-h-11 px-3 rounded-control border border-solid border-control-border has-checked:bg-surface-soft cursor-pointer"
                >
                  <input
                    type="radio"
                    name={`${id}-mode`}
                    value={mode}
                    checked={selection.mode === mode}
                    onChange={() => change({ mode })}
                    className="accent-primary"
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div
            className={`${!productPage ? 'editorial-booking-fields' : ''} grid gap-x-4 items-start ${productPage ? '' : selection.mode === 'range' ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}
          >
            <TextField
              id={`${id}-start`}
              label={
                selection.mode === 'single' ? 'Tanggal acara' : 'Tanggal mulai'
              }
              type="date"
              required
              value={selection.start}
              min="1000-01-01"
              max="9999-12-30"
              onChange={(e) => change({ start: e.target.value })}
              {...(error?.field === 'start' ? { error: error.message } : {})}
            />
            {selection.mode === 'range' && (
              <TextField
                id={`${id}-last`}
                label="Tanggal terakhir dipakai"
                type="date"
                required
                value={selection.last}
                min={selection.start || '1000-01-01'}
                max="9999-12-30"
                hint="Tanggal ini masih termasuk pemakaian."
                onChange={(e) => change({ last: e.target.value })}
                {...(error?.field === 'last' ? { error: error.message } : {})}
              />
            )}
            <TextField
              id={`${id}-quantity`}
              label="Jumlah unit"
              value={selection.quantity}
              onChange={(e) => change({ quantity: e.target.value })}
              {...(error?.field === 'quantity' ? { error: error.message } : {})}
              type="number"
              min={1}
              step={1}
            />
          </div>
          <p className="text-sm text-text-muted mt-0" id={`${id}-help`}>
            {duration !== null ? `Durasi pemakaian: ${duration} hari. ` : ''}
            {productPage
              ? 'Cek stok sebelum melanjutkan ke detail pesanan.'
              : 'Tanggal terakhir termasuk hari pemakaian. Jam serah terima dan pengembalian mengikuti ketentuan yang disetujui.'}
          </p>
          <Button
            type="submit"
            pending={state.kind === 'loading'}
            pendingLabel="Memeriksa ketersediaan…"
          >
            {state.kind === 'initial'
              ? 'Cek ketersediaan'
              : 'Periksa ulang ketersediaan'}
          </Button>
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={`mt-5 rounded-control p-4 border border-solid leading-relaxed ${resultTones[tone]}`}
          >
            {message}
          </div>
          <p className="text-sm font-semibold mb-0">
            Pengecekan tidak menahan unit. Ketersediaan dapat berubah.
          </p>
          {state.kind === 'ready' && state.result.can_fulfill && (
            <div className="mt-5">
              {productPage && !selectedPackage ? (
                <a href="#harga">Pilih paket untuk melanjutkan</a>
              ) : selectedPackage &&
                !selectedPackage.description &&
                !selectedPackage.rates.some(({ days }) => days === duration) ? (
                <p className="m-0 text-sm">
                  Paket ini belum memiliki tarif untuk {duration} hari.{' '}
                  <a href="#harga">Pilih paket lain</a> atau ubah tanggal.
                </p>
              ) : (
                <ActionLink
                  href={`/checkout?${new URLSearchParams({
                    mode: selection.mode,
                    start: selection.start,
                    last: selection.last,
                    quantity: selection.quantity,
                    ...(selectedPackage
                      ? {
                          package: selectedPackage.id,
                          package_revision: selectedPackage.revision_id,
                        }
                      : {}),
                  })}`}
                >
                  Lengkapi detail pesanan
                </ActionLink>
              )}
            </div>
          )}
        </form>
      </div>
    </section>
  );
}
