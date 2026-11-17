import type { Metadata } from 'next';
import './editorial.css';
import { EditorialHome } from '../screens/editorial-home';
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
  return <EditorialHome />;
}
