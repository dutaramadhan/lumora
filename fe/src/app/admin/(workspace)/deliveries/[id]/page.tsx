import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FulfillmentWorkspace } from '../../../../../screens/fulfillment-workspace';
export const metadata: Metadata = { title: 'Detail pengiriman & pickup' };
export default async function DeliveryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) notFound();
  return (
    <>
      <h1>Pengiriman &amp; pickup</h1>
      <FulfillmentWorkspace detailId={id.toLowerCase()} />
    </>
  );
}
