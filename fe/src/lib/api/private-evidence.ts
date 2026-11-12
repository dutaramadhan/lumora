import {
  AdminApiError,
  ADMIN_AUTH_EVENT,
  createAdminTransport,
  record,
} from './admin';
import { reservationId } from './reservation-admin';
const formats = ['image/jpeg', 'image/png', 'image/webp'];
export function validEvidenceFile(file: File) {
  return formats.includes(file.type) && file.size > 0 && file.size <= 5242880;
}
export function createPrivateEvidenceClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  return {
    async upload(file: File, csrf: string) {
      if (!validEvidenceFile(file))
        throw new TypeError('Gunakan JPEG/PNG/WebP maksimal 5 MiB.');
      const d = record(
        (
          await request('/api/admin/media/evidence', {
            method: 'POST',
            binary: file,
            csrf,
          })
        ).data,
      );
      if (
        d.kind !== 'EVIDENCE' ||
        d.archived !== false ||
        d.published !== false
      )
        throw new TypeError('Invalid private evidence');
      return reservationId(d.id);
    },
    async image(id: string, signal: AbortSignal) {
      const r = await fetcher(`/api/admin/media/${reservationId(id)}/content`, {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (!r.ok) {
        if (
          !signal.aborted &&
          typeof window !== 'undefined' &&
          [401, 403].includes(r.status)
        )
          window.dispatchEvent(
            new CustomEvent(ADMIN_AUTH_EVENT, {
              detail: { status: r.status, code: 'ACCESS_DENIED' },
            }),
          );
        throw new AdminApiError(r.status, 'REQUEST_FAILED');
      }
      if (!formats.includes(r.headers.get('content-type') ?? ''))
        throw new TypeError('Invalid private image');
      const b = await r.blob();
      if (!b.size || b.size > 5242880)
        throw new TypeError('Invalid private image size');
      return b;
    },
  };
}
