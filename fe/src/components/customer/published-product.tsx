'use client';
import { useEffect, useState } from 'react';
import { Button, Feedback } from '../ui/controls';
import { ApiError } from '../../lib/api/client';
import {
  createPublicCatalogClient,
  type PublicProduct,
} from '../../lib/api/public-catalog';
const client = createPublicCatalogClient();
export function useProduct() {
  const [state, setState] = useState<{
      kind: 'loading' | 'ready' | 'empty' | 'error';
      product: PublicProduct | null;
    }>({ kind: 'loading', product: null }),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setState({ kind: 'loading', product: null });
    void client
      .product(abort.signal)
      .then((product) => {
        if (!abort.signal.aborted) setState({ kind: 'ready', product });
      })
      .catch((error) => {
        if (!abort.signal.aborted)
          setState({
            kind:
              error instanceof ApiError && error.status === 404
                ? 'empty'
                : 'error',
            product: null,
          });
      });
    return () => abort.abort();
  }, [revision]);
  return { ...state, retry: () => setRevision((value) => value + 1) };
}
export function LoadState({
  kind,
  retry,
}: {
  kind: string;
  retry: () => void;
}) {
  return kind === 'ready' ? null : (
    <div>
      {kind === 'loading' ? (
        <Feedback kind="loading">Memuat informasi produk…</Feedback>
      ) : kind === 'empty' ? (
        <Feedback kind="empty">
          Informasi produk belum tersedia untuk publik.
        </Feedback>
      ) : (
        <Feedback kind="error">
          Informasi produk belum dapat dimuat. Periksa koneksi dan coba lagi.
        </Feedback>
      )}
      {kind !== 'loading' && (
        <div className="flex flex-wrap gap-[0.85rem] my-6">
          <Button variant="secondary" onClick={retry}>
            Muat ulang informasi
          </Button>
        </div>
      )}
    </div>
  );
}
