import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ReservationsWorkspace } from '../../../../../screens/reservations-workspace';
export const metadata: Metadata = { title: 'Detail reservasi' };
export default async function ReservationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) notFound();
  return (
    <>
      <h1>Reservasi</h1>
      <ReservationsWorkspace detailId={id.toLowerCase()} />
    </>
  );
}
