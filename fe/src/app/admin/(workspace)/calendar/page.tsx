import type { Metadata } from 'next';
import { ReservationCalendar } from '../../../../screens/reservation-calendar';
export const metadata: Metadata = { title: 'Kalender unit' };
export default function CalendarPage() {
  return (
    <>
      <h1>Kalender unit</h1>
      <ReservationCalendar />
    </>
  );
}
