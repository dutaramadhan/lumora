# Operational cash reports (#63)

The Owner can read `GET /api/admin/reports/cash-summary?start=YYYY-MM-DD&end=YYYY-MM-DD`.
Both dates are required and define a half-open Asia/Jakarta date range. The
response includes `period`, `currency: IDR`, `cash` for the selected range,
and `current` for balances at query time. Each request uses one consistent
database snapshot.

- Rental receipts use the actual receipt time and current verified PAID
  classification. Verified refunds use their own actual refund time, even
  when the receipt was in another period.
- Review receipts and verified refunds of review funds appear separately.
  Current unresolved funds and pending/review attempt counts are traceable
  via the outstanding endpoint. Pending attempts do not contribute cash.
- Deposit collection, application to damage, and refund are separate amounts.
  Held deposit is a current liability. Applying an existing deposit records
  no new cash receipt. Separate damage receipts use their actual receipt time.
- Operational cash surplus equals verified rental receipts less verified
  rental refunds, plus separate damage receipts, less recorded expenses. This
  can be negative. Deposit movements and unresolved review money are excluded.

Current rental outstanding sums the open balance on confirmed or fulfilled
reservations, including completed bookings with an unpaid balance. Holds,
cancelled and expired bookings do not create rental receivables. Current
damage receivables and held deposits still appear independently of status.
These are live projections rather than historical month-close balances.

`GET /api/admin/reports/outstanding?after=…` returns up to 25 bookings with
balances or pending/review attempts, ordered by creation time and ID descending.
Rows contain booking identity, status, exact amounts and counts. Both endpoints
require an active Owner session and return private, no-store data. All amounts
and count fields are canonical decimal strings.

The Owner workspace (#64) is at `/admin/reports`. It opens on the current
Jakarta month through today. The selected last date is inclusive on screen.
Period cash and current balances have separate sections. Follow the source
links to payments, expenses, returns, or a specific reservation.
