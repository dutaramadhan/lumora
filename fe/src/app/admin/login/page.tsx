import type { Metadata } from 'next';
import { AdminShell } from '../../../components/admin/shell';

export const metadata: Metadata = { title: 'Masuk administrasi' };
export default function SignInPage() {
  return <AdminShell>{null}</AdminShell>;
}
