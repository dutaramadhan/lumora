import type { Metadata } from 'next';
import { LegalContent } from '../../screens/public-catalog';
export const metadata: Metadata = {
  title: 'Kebijakan Privasi',
  description: 'Informasi kebijakan privasi Lumora yang telah disetujui.',
};
export default function PrivacyPage() {
  return <LegalContent kind="privacy" />;
}
