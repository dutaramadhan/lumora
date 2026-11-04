import type { Metadata } from 'next';
import { PageShell } from '../../../../components/page-shell';
import { UserAccess } from '../../../../screens/user-access';

export const metadata: Metadata = {
  title: 'Akses pengguna',
  robots: { index: false, follow: false },
};
export default function UserAccessPage() {
  return (
    <PageShell title="Akses pengguna">
      <UserAccess />
    </PageShell>
  );
}
