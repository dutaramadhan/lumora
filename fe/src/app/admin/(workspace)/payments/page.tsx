import type { Metadata } from 'next';
import { PaymentWorkspace } from '../../../../screens/payment-workspace';
export const metadata: Metadata = { title: 'Pembayaran' };
export default function PaymentsPage() {
  return (
    <>
      <h1>Pembayaran</h1>
      <PaymentWorkspace />
    </>
  );
}
