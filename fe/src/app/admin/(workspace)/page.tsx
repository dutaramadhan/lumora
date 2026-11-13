import type { Metadata } from 'next';
import { OperationalDashboard } from '../../../screens/operational-dashboard';
export const metadata: Metadata = { title: 'Administrasi' };
export default function AdminPage() {
  return (
    <>
      <h1>Administrasi Lumora</h1>
      <OperationalDashboard />
    </>
  );
}
