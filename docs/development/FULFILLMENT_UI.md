# Admin fulfillment workspace (#53)

Admin and Owner open **Pengiriman** in the sidebar. The schedule defaults to today
in Asia/Jakarta. Choose the upcoming 31-day view or apply an inclusive date range,
method and reservation status. A schedule row opens the reservation's fulfillment
detail, where the planned appointment, destination, unit, recipient and actual
timestamps can be reviewed. An unconfigured pickup hour is shown as unset.

- Delivery follows **Dikonfirmasi → Disiapkan → Siap diserahkan → Sedang disewa**.
  Pickup also permits direct handover from Dikonfirmasi or Disiapkan. The
  operational history shows skipped stages and the responsible operator.
- The detail shows minimum snapshot DP, verified net rental payment, rental
  balance and actual held deposit. Record a deposit only after receiving it.
  Enter the actual integer rupiah amount, method, reference, WIB time, reason and
  private proof, then confirm receipt. The deposit ledger has its own version.
- For handover, enter recipient, actual WIB time and private proof for every
  allocated unit. Review and confirm the complete batch. Express rechecks the
  version, assignments, prior inspection clearance, payment, deposit and approved
  handover window before committing. Production window policy remains #12.
- If the network disconnects after submission, retry the same frozen request.
  The page keeps its idempotency key in memory. A fresh tab or reload loses that
  draft. Check current status and history before starting another command when
  the outcome is unclear. A definitive version conflict refreshes the record.
- Uploads accept JPEG, PNG and WebP up to 5 MiB. A successful upload stages a
  private evidence ID for the later command. Closing the form before committing
  may leave an unlinked private upload. Previews use authenticated Blob URLs and
  release them when dismissed or when the record is unmounted.

Next.js fetches private records after session verification. The detail uses
`reservation.dp_due` from the Express fulfillment DTO and reads the actual
deposit ledger separately. All allocation, financial and status decisions stay
in Express. See [backend contracts](FULFILLMENT.md).

Run `npm run check` for lint, format, type and unit checks. Run
`npm run smoke --workspace fe` for browser journeys and
`npm run test:contracts --workspace fe` with `TEST_DATABASE_ADMIN_URL` pointed at
a disposable PostgreSQL test cluster for the real Express contract tests.
