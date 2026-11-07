import type { Metadata } from 'next';
import { BookingStatus } from '../../screens/booking-status';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Cek status booking',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export default function BookingPage() {
  return <BookingStatus />;
}
