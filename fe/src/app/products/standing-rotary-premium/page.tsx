import type { Metadata } from 'next';
import { PublicCatalog } from '../../../screens/public-catalog';
export const metadata: Metadata = {
  title: 'Produk Standing Rotary Hantaran',
  description:
    'Pilihan paket standing rotary Lumora, deskripsi dan tarif sewa.',
  openGraph: {
    title: 'Produk Lumora',
    description: 'Detail standing rotary hantaran dan informasi penyewaan.',
    type: 'website',
    locale: 'id_ID',
  },
};
export default function ProductPage() {
  return <PublicCatalog />;
}
