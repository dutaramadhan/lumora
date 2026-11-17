import type { Metadata } from 'next';
import './admin.css';
import type { ReactNode } from 'react';
import { AdminSessionProvider } from '../../components/admin/session';

export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="admin-theme">
      <AdminSessionProvider>{children}</AdminSessionProvider>
    </div>
  );
}
