import type { Metadata } from 'next';
import { FulfillmentWorkspace } from '../../../../screens/fulfillment-workspace';
export const metadata: Metadata = { title: 'Pengiriman & pickup' };
export default function DeliveriesPage() {
  return (
    <>
      <h1>Pengiriman &amp; pickup</h1>
      <FulfillmentWorkspace />
    </>
  );
}
