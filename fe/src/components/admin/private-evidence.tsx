'use client';
import { useEffect, useId, useRef, useState } from 'react';
import {
  createPrivateEvidenceClient,
  validEvidenceFile,
} from '../../lib/api/private-evidence';
import { AdminApiError } from '../../lib/api/admin';
import { Button, Feedback } from '../ui/controls';
const client = createPrivateEvidenceClient();
export function PrivateEvidence({
  id,
  disabled = false,
}: {
  id: string;
  disabled?: boolean;
}) {
  const [image, setImage] = useState<{ id: string; url: string } | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null),
    blob = useRef<string | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      if (blob.current) URL.revokeObjectURL(blob.current);
    },
    [id],
  );
  function hide() {
    request.current?.abort();
    if (blob.current) URL.revokeObjectURL(blob.current);
    blob.current = null;
    setImage(null);
    setBusy(false);
  }
  async function open() {
    const a = new AbortController();
    request.current?.abort();
    request.current = a;
    setBusy(true);
    setError('');
    try {
      const b = await client.image(id, a.signal);
      if (a.signal.aborted) return;
      if (blob.current) URL.revokeObjectURL(blob.current);
      blob.current = URL.createObjectURL(b);
      setImage({ id, url: blob.current });
    } catch {
      if (!a.signal.aborted)
        setError(
          'Bukti privat belum dapat ditampilkan. Periksa sesi dan koneksi.',
        );
    } finally {
      if (!a.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="my-3">
      <Button
        variant="secondary"
        disabled={disabled}
        pending={busy}
        onClick={() => void open()}
      >
        Lihat bukti privat
      </Button>
      {error && <Feedback kind="error">{error}</Feedback>}
      {image?.id === id && (
        <>
          {/* Private Blob URLs stay in the browser. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image.url}
            alt="Bukti operasional privat"
            className="mt-3 max-h-96 max-w-full rounded-control object-contain"
          />
          <Button variant="secondary" onClick={hide}>
            Sembunyikan bukti
          </Button>
        </>
      )}
    </div>
  );
}
export function EvidenceUpload({
  optional = false,
  name,
  label,
  csrf,
  disabled,
  onBusy,
}: {
  optional?: boolean;
  name: string;
  label: string;
  csrf: string;
  disabled: boolean;
  onBusy: (value: boolean) => void;
}) {
  const inputId = useId(),
    [file, setFile] = useState<File | null>(null),
    [id, setId] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [error, setError] = useState('');
  const alive = useRef(true),
    sending = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function upload() {
    if (!file || sending.current || disabled || uncertain) return;
    if (!validEvidenceFile(file)) {
      setError('Gunakan JPEG/PNG/WebP maksimal 5 MiB.');
      return;
    }
    sending.current = true;
    setBusy(true);
    onBusy(true);
    setError('');
    try {
      const result = await client.upload(file, csrf);
      if (alive.current) setId(result);
    } catch (e) {
      if (alive.current) {
        const known = e instanceof AdminApiError && e.status === 400;
        setUncertain(!known);
        setError(
          known
            ? 'Gambar ditolak. Pilih gambar yang valid.'
            : 'Hasil unggahan belum pasti. Tidak ada perintah finansial atau serah terima yang dikirim. Tutup formulir dan periksa bukti sebelum mengunggah lagi.',
        );
      }
    } finally {
      sending.current = false;
      if (alive.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }
  return (
    <div className="my-5">
      <label htmlFor={inputId} className="block font-semibold">
        {label} {optional ? '(opsional)' : '(wajib)'}
      </label>
      <p>JPEG, PNG atau WebP, maksimal 5 MiB. Bukti tetap privat.</p>
      {!id && (
        <>
          <input
            id={inputId}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={disabled || busy || uncertain}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setError('');
            }}
            className="block min-h-11 max-w-full"
          />
          <Button
            variant="secondary"
            disabled={disabled || !file || uncertain}
            pending={busy}
            onClick={() => void upload()}
          >
            Unggah {label.toLowerCase()}
          </Button>
        </>
      )}
      {id && (
        <>
          <p role="status">
            Bukti siap ditautkan setelah perintah dikonfirmasi.
          </p>
          <input type="hidden" name={name} value={id} />
          <PrivateEvidence id={id} disabled={disabled} />
        </>
      )}
      {error && <Feedback kind="error">{error}</Feedback>}
    </div>
  );
}
