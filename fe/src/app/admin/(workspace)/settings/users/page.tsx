import type { Metadata } from 'next';
import { UserAccess } from '../../../../../screens/user-access';
export const metadata: Metadata = { title: 'Akses pengguna' };
export default function UserAccessPage() {
  return (
    <>
      <h1>Akses pengguna</h1>
      <UserAccess />
    </>
  );
}
