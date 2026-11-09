import type { Metadata } from 'next';
import { ReservationsWorkspace } from '../../../../screens/reservations-workspace';
export const metadata: Metadata = { title: 'Reservasi' };
export default function ReservationsPage() {
  return (
    <>
      <h1>Reservasi</h1>
      <ReservationsWorkspace />
    </>
  );
}
