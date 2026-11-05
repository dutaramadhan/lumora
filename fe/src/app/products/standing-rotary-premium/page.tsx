import type { Metadata } from 'next';
import { PublicCatalog } from '../../../screens/public-catalog';
export const metadata: Metadata = {
  title: 'Produk Standing Rotary Hantaran',
  description:
    'Foto, spesifikasi, harga, deposit dan ketentuan produk Lumora yang tersedia untuk publik.',
  openGraph: {
    title: 'Produk Lumora',
    description: 'Detail standing rotary hantaran dan informasi penyewaan.',
    type: 'website',
    locale: 'id_ID',
  },
};
export default function ProductPage() {
  return <PublicCatalog detail />;
}
