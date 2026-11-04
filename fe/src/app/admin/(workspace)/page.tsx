import type { Metadata } from 'next';
import { Feedback } from '../../../components/ui/controls';
export const metadata: Metadata = { title: 'Administrasi' };
export default function AdminPage() {
  return (
    <>
      <h1>Administrasi Lumora</h1>
      <Feedback kind="empty">
        Ringkasan operasional belum tersedia. Pilih bagian melalui navigasi
        administrasi.
      </Feedback>
    </>
  );
}
