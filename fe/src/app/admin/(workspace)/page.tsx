import type { Metadata } from 'next';
import { OperationalDashboard } from '../../../screens/operational-dashboard';
export const metadata: Metadata = { title: 'Dashboard' };
export default function AdminPage() {
  return <OperationalDashboard />;
}
