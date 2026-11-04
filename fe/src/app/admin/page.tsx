import type { Metadata } from 'next';
import { PageShell } from '../../components/page-shell';

export const metadata: Metadata = { title: 'Administrasi' };

export default function AdminPage() {
  return (
    <PageShell title="Administrasi Lumora">
      <p>Akses administrasi belum tersedia.</p>
    </PageShell>
  );
}
