'use client';

import { useAdminSession } from '../components/admin/session';
import { VisualMediaEditor } from './visual-media-editor';

export function WebsiteContentEditor() {
  const { state } = useAdminSession();
  if (state.kind !== 'ready' || state.identity.role !== 'OWNER') return null;
  return (
    <>
      <h1>Konten Website</h1>
      <p className="text-sm text-text-muted">
        Atur hero beranda dan galeri. Foto paket bisa dipakai kembali.
      </p>
      <VisualMediaEditor
        csrf={state.identity.csrf}
        disabled={state.validating}
      />
    </>
  );
}
