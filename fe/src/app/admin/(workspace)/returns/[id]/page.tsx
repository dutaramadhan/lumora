import { notFound } from 'next/navigation';
import { ReturnsWorkspace } from '../../../../../screens/returns-workspace';
export const metadata = { title: 'Detail pengembalian' };
export default async function ReturnDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) notFound();
  return (
    <>
      <h1>Pengembalian</h1>
      <ReturnsWorkspace id={id.toLowerCase()} />
    </>
  );
}
