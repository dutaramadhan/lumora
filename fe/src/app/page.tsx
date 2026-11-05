import type { Metadata } from 'next';
import { PublicCatalog } from '../screens/public-catalog';
export const metadata: Metadata = {
  title: 'Sewa Standing Rotary Hantaran',
  description:
    'Informasi produk dan ketentuan penyewaan standing rotary hantaran Lumora.',
  openGraph: {
    title: 'Lumora — Standing Rotary Hantaran',
    description: 'Kenali produk dan ketentuan penyewaan Lumora.',
    type: 'website',
    locale: 'id_ID',
  },
};

export default function HomePage() {
  return <PublicCatalog />;
}
