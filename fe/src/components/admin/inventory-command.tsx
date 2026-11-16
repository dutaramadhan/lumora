'use client';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { AdminApiError, type AdminIdentity, record } from '../../lib/api/admin';
import {
  createInventoryAdminClient,
  definitiveInventoryFailure,
  inventoryFailure,
  type InventoryAction,
  type InventoryUnit,
} from '../../lib/api/inventory-admin';
import { Dialog } from '../ui/dialog';
import { Button, Feedback } from '../ui/controls';
const client = createInventoryAdminClient();
export function InventoryCommand({
  action,
  id,
  block = null,
  identity,
  disabled,
  title,
  prepare,
  children,
  onClose,
  onDone,
  onStale,
}: {
  action: InventoryAction | 'create';
  id: string | null;
  block?: string | null;
  identity: AdminIdentity;
  disabled: boolean;
  title: string;
  prepare: (form: HTMLFormElement) => Record<string, unknown>;
  children: ReactNode;
  onClose: () => void;
  onDone: (unit: InventoryUnit) => void;
  onStale: () => void;
}) {
  const [review, setReview] = useState<Record<string, unknown> | null>(
      action === 'create' ? {} : null,
    ),
    [busy, setBusy] = useState(false),
    [locked, setLocked] = useState(false),
    [discard, setDiscard] = useState(false),
    [error, setError] = useState('');
  const attempt = useRef<{ body: Record<string, unknown>; key: string } | null>(
      null,
    ),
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
          'Periksa hasil perintah atau tinggalkan formulir secara eksplisit sebelum berpindah halaman.',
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
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : 'Periksa seluruh isian sebelum melanjutkan.',
      );
    }
  }
  async function send() {
    if (disabled || sending.current) return;
    if (!attempt.current) {
      if (!review) return;
      attempt.current = { body: review, key: crypto.randomUUID() };
    }
    const a = attempt.current;
    sending.current = true;
    setBusy(true);
    setLocked(true);
    setReview(null);
    setError('');
    try {
      const unit =
        action === 'create'
          ? await client.createUnit(a.key, identity.csrf)
          : await client.command(
              action,
              id!,
              block,
              a.body,
              a.key,
              identity.csrf,
            );
      if (alive.current) {
        attempt.current = null;
        onDone(unit);
      }
    } catch (e) {
      if (!alive.current) return;
      setError(inventoryFailure(e));
      if (definitiveInventoryFailure(e) && !uncertain.current) {
        attempt.current = null;
        setLocked(false);
        if (
          e instanceof AdminApiError &&
          e.code === 'INVENTORY_VERSION_CONFLICT'
        )
          onStale();
      } else uncertain.current = true;
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section
      aria-label={title}
      className="my-6 rounded-card border border-solid border-border bg-surface p-5 md:p-7"
    >
      <h2 tabIndex={-1} ref={heading} className="mt-0">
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
            Hasil belum dipastikan. Isian dan kunci dipertahankan. Jangan
            membuat perintah baru sebelum memeriksa hasilnya.
          </Feedback>
        )}
        <div className="mt-5 flex flex-wrap gap-3">
          {locked ? (
            <Button
              disabled={disabled}
              pending={busy}
              onClick={() => void send()}
            >
              Ulangi permintaan yang sama
            </Button>
          ) : (
            <Button type="submit" disabled={disabled || busy}>
              {action === 'create' ? 'Tambah unit' : 'Tinjau perintah'}
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={disabled || busy}
            onClick={() => (locked ? setDiscard(true) : onClose())}
          >
            {locked ? 'Tinggalkan formulir' : 'Tutup formulir'}
          </Button>
        </div>
      </form>
      <Dialog
        open={Boolean(review)}
        title={
          action === 'create'
            ? 'Tambah unit standing rotary?'
            : 'Konfirmasi perintah inventori'
        }
        description={
          action === 'create'
            ? 'Kode dibuat otomatis. Periksa kondisi unit sebelum mengaktifkannya.'
            : 'Server memeriksa ulang sesi, versi dan konflik. Perintah ini bukan bukti unit tersedia atau perbaikan selesai.'
        }
        onDismiss={() => (action === 'create' ? onClose() : setReview(null))}
        fallbackFocus={heading}
      >
        <p className="font-semibold">{title}</p>
        {review && (
          <dl className="grid gap-2 wrap-anywhere">
            {Object.entries(review)
              .filter(([key]) => key !== 'evidence_id')
              .map(([key, value]) => (
                <div key={key}>
                  <dt className="font-semibold">
                    {(
                      {
                        version: 'Versi yang ditinjau',
                        condition: 'Kondisi',
                        is_active: 'Diaktifkan',
                        start_date: 'Mulai maintenance',
                        end_date: 'Batas akhir eksklusif',
                        caption: 'Keterangan foto',
                        reason: 'Alasan',
                      } as Record<string, string>
                    )[key] ?? key}
                  </dt>
                  <dd className="m-0 whitespace-pre-wrap">
                    {typeof value === 'boolean'
                      ? value
                        ? 'Ya'
                        : 'Tidak'
                      : key === 'condition'
                        ? (
                            {
                              GOOD: 'Baik',
                              MINOR_DAMAGE: 'Kerusakan ringan',
                              DAMAGED: 'Rusak',
                            } as Record<string, string>
                          )[String(value)]
                        : String(value)}
                  </dd>
                </div>
              ))}
          </dl>
        )}
        <div className="mt-5 flex flex-wrap gap-3">
          <Button disabled={disabled || busy} onClick={() => void send()}>
            {action === 'create' ? 'Tambah unit' : 'Kirim perintah'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => (action === 'create' ? onClose() : setReview(null))}
          >
            {action === 'create' ? 'Batal' : 'Kembali ke formulir'}
          </Button>
        </div>
      </Dialog>
      <Dialog
        open={discard}
        title="Tinggalkan hasil yang belum pasti?"
        description="Perintah mungkin sudah tersimpan. Periksa kondisi dan riwayat terbaru sebelum membuat perintah baru. Formulir tidak disimpan di browser."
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
