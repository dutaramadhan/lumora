'use client';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../ui/controls';
import {
  createPaymentAdminClient,
  paymentAdminFailure,
} from '../../lib/api/payment-admin';
const client = createPaymentAdminClient();
export function PaymentEvidence({
  id,
  disabled = false,
}: {
  id: string | null;
  disabled?: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    request = useRef<AbortController | null>(null),
    blob = useRef<string | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      if (blob.current) URL.revokeObjectURL(blob.current);
    },
    [id],
  );
  async function open() {
    if (!id) return;
    const abort = new AbortController();
    request.current?.abort();
    request.current = abort;
    setBusy(true);
    setError('');
    try {
      const data = await client.evidence(id, abort.signal);
      if (abort.signal.aborted) return;
      if (blob.current) URL.revokeObjectURL(blob.current);
      blob.current = URL.createObjectURL(data);
      setUrl(blob.current);
    } catch (e) {
      if (!abort.signal.aborted) setError(paymentAdminFailure(e));
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  if (!id) return null;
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
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {url && (
        <>
          {/* Private authenticated Blob URL; never sent to an image optimizer. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt="Bukti pembayaran privat"
            className="mt-3 max-h-96 max-w-full rounded-control object-contain"
          />
          <Button
            variant="secondary"
            onClick={() => {
              if (blob.current) URL.revokeObjectURL(blob.current);
              blob.current = null;
              setUrl(null);
            }}
          >
            Sembunyikan bukti
          </Button>
        </>
      )}
    </div>
  );
}
