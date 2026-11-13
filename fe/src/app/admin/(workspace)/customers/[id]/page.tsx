import { notFound } from 'next/navigation';
import { CustomersWorkspace } from '../../../../../screens/customers-workspace';
export const metadata = { title: 'Riwayat pelanggan' };
export default async function CustomerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) notFound();
  return (
    <>
      <h1>Riwayat pelanggan</h1>
      <CustomersWorkspace id={id.toLowerCase()} />
    </>
  );
}
