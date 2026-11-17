'use client';
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from 'react';
import { Button, Feedback } from '../ui/controls';
import { Dialog } from '../ui/dialog';
import { AdminApiError, type AdminIdentity, record } from '../../lib/api/admin';
import {
  createReservationAdminClient,
  definitiveReservationFailure,
  reservationFailure,
  type ReservationCommand,
} from '../../lib/api/reservation-admin';
import { periodText } from './reservation-display';

const client = createReservationAdminClient();
export function ReservationSubmit({
  kind,
  id,
  identity,
  disabled,
  title,
  prepare,
  children,
  onClose,
  onDone,
  onStale,
  confirmation,
}: {
  kind: ReservationCommand;
  id: string | null;
  identity: AdminIdentity;
  disabled: boolean;
  title: string;
  prepare: (form: HTMLFormElement) => unknown;
  children: ReactNode;
  confirmation?: ReactNode;
  onClose: () => void;
  onDone: (id: string) => void;
  onStale?: () => void;
}) {
  const [review, setReview] = useState<Record<string, unknown> | null>(null),
    [busy, setBusy] = useState(false),
    [locked, setLocked] = useState(false),
    [error, setError] = useState(''),
    [discard, setDiscard] = useState(false);
  const attempt = useRef<{ key: string; body: unknown } | null>(null),
    uncertain = useRef(false),
    sending = useRef(false),
    alive = useRef(true),
    heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!locked) return;
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const navigate = (e: MouseEvent) => {
      const a =
        e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (
        a instanceof HTMLAnchorElement &&
        !a.getAttribute('href')?.startsWith('#') &&
        a.target !== '_blank' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        setError(
          'Periksa hasil perintah atau pilih Tinggalkan formulir sebelum berpindah halaman.',
        );
      }
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', navigate, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', navigate, true);
    };
  }, [locked]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (disabled || busy || locked) return;
    try {
      setReview(record(prepare(e.currentTarget)));
      setError('');
    } catch (err) {
      setError(
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : 'Periksa seluruh isian wajib, tanggal dan rincian biaya sebelum melanjutkan.',
      );
    }
  }
  async function send() {
    if (sending.current || disabled) return;
    if (!attempt.current) {
      if (!review) return;
      attempt.current = { key: crypto.randomUUID(), body: review };
    }
    const current = attempt.current;
    sending.current = true;
    setLocked(true);
    setBusy(true);
    setReview(null);
    setError('');
    try {
      const receipt = await client.command(
        kind,
        id,
        current.body,
        current.key,
        identity.csrf,
      );
      if (alive.current) {
        attempt.current = null;
        uncertain.current = false;
        onDone(receipt.id);
      }
    } catch (err) {
      if (!alive.current) return;
      setError(reservationFailure(err));
      if (definitiveReservationFailure(err) && !uncertain.current) {
        attempt.current = null;
        setLocked(false);
        if (
          err instanceof AdminApiError &&
          [
            'RESERVATION_VERSION_CONFLICT',
            'PACKAGE_VERSION_CONFLICT',
            'TERMS_VERSION_CONFLICT',
          ].includes(err.code)
        )
          onStale?.();
      } else uncertain.current = true;
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const booking = review?.booking ? record(review.booking) : review;
  return (
    <section
      className="rounded-card border border-solid border-border bg-surface p-5 md:p-7"
      aria-label={title}
    >
      <h2 className="mt-0" ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <form aria-label={title} onSubmit={submit}>
        <fieldset
          disabled={disabled || busy || locked || Boolean(review)}
          className="m-0 min-w-0 border-0 p-0"
        >
          {children}
        </fieldset>
        {error && <Feedback kind="error">{error}</Feedback>}
        {locked && (
          <Feedback kind="notice">
            Hasil belum dipastikan. Isian dipertahankan untuk percobaan ulang
            yang sama. Jangan membuat formulir baru atau mencatat uang lagi.
          </Feedback>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          {!locked ? (
            <Button type="submit" disabled={disabled || busy}>
              Tinjau perintah
            </Button>
          ) : (
            <Button
              disabled={disabled || busy}
              pending={busy}
              onClick={() => void send()}
            >
              Ulangi permintaan yang sama
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={busy || disabled}
            onClick={() => (locked ? setDiscard(true) : onClose())}
          >
            {locked ? 'Tinggalkan formulir' : 'Tutup formulir'}
          </Button>
        </div>
      </form>
      <Dialog
        open={Boolean(review)}
        title="Konfirmasi perintah reservasi"
        description="Periksa data berikut. Sesi, stok, tenggat dan kondisi reservasi diperiksa kembali saat perintah dikirim."
        onDismiss={() => setReview(null)}
        fallbackFocus={heading}
      >
        <p className="font-semibold">{title}</p>
        {booking &&
          typeof booking.rental_start === 'string' &&
          typeof booking.rental_end === 'string' && (
            <p>
              Pemakaian: {periodText(booking.rental_start, booking.rental_end)}
            </p>
          )}
        {Boolean(review?.booking) && review && (
          <p>
            Pemesan: {String(record(record(review.booking).customer).full_name)}
          </p>
        )}
        {review && (
          <p className="whitespace-pre-wrap">Alasan: {String(review.reason)}</p>
        )}
        {Boolean(review?.policy_reference) && review && (
          <p>Referensi kebijakan: {String(review.policy_reference)}</p>
        )}
        {confirmation}
        <div className="mt-5 flex flex-wrap gap-3">
          <Button disabled={disabled || busy} onClick={() => void send()}>
            Kirim perintah
          </Button>
          <Button variant="secondary" onClick={() => setReview(null)}>
            Kembali ke formulir
          </Button>
        </div>
      </Dialog>
      <Dialog
        open={discard}
        title="Tinggalkan hasil yang belum pasti?"
        description="Perintah mungkin sudah tersimpan. Periksa daftar atau detail reservasi sebelum membuat perintah baru. Data formulir tidak disimpan di browser."
        onDismiss={() => setDiscard(false)}
        fallbackFocus={heading}
      >
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => setDiscard(false)}>
            Pertahankan formulir
          </Button>
          <Button onClick={onClose}>Tinggalkan dan periksa data</Button>
        </div>
      </Dialog>
    </section>
  );
}
