import type { Metadata } from 'next';
import { LegalContent } from '../../screens/public-catalog';
export const metadata: Metadata = {
  title: 'Syarat dan Ketentuan',
  description:
    'Ketentuan sewa, deposit dan pembatalan Lumora yang telah disetujui.',
};
export default function TermsPage() {
  return <LegalContent kind="terms" />;
}
