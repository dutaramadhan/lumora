import type { Metadata } from 'next';
import { GuestCheckout } from '../../screens/guest-checkout';
export const metadata: Metadata = {
  title: 'Lengkapi pesanan',
  robots: { index: false, follow: false },
};
export default function CheckoutPage() {
  return <GuestCheckout />;
}
