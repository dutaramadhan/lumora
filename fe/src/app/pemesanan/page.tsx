import type { Metadata } from 'next';
import { PackageBooking } from '../../screens/public-catalog';

export const metadata: Metadata = {
  title: 'Pemesanan Standing Rotary',
  description:
    'Pilih paket dan tanggal pemakaian untuk mengecek ketersediaan unit Lumora.',
};

export default async function BookingPage({
  searchParams,
}: {
  searchParams: Promise<{ package?: string | string[] }>;
}) {
  const query = await searchParams;
  return (
    <PackageBooking
      initialPackage={typeof query.package === 'string' ? query.package : ''}
    />
  );
}
