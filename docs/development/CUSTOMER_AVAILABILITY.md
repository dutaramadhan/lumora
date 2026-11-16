# Customer availability selection (#34)

Homepage and product detail share `AvailabilitySelection`, a customer component
using the existing shared controls and Tailwind tokens. Simple utilities stay in
JSX; the small result-tone map lives beside the component. No companion styles
file, additional UI library or backend is introduced.

## Calendar input and advisory results

The default **Satu hari** mode asks for **Tanggal acara**. **Beberapa hari** asks
for **Tanggal mulai** and **Tanggal terakhir dipakai**, explicitly including that
last usage day. Quantity is a positive integer. A duration helper counts calendar usage
days; it does not compute prices or approve handoff/return hours.

`usagePeriod` normalizes display selection into the existing half-open API dates:

- 5 November 2026 only → start `2026-11-05`, end `2026-11-06`, one day.
- 5–8 November 2026 → start `2026-11-05`, end `2026-11-09`, four days.

UTC midnight is used solely for date arithmetic, avoiding browser timezone/DST
shifts of local calendar labels. Invalid calendar dates, reversed ranges, year
overflow and invalid quantities are rejected before transport. The existing API
year range is 1000–9999; a last usage day whose exclusive successor cannot fit is
invalid. No min/max duration, lead time, tariff or earliest booking day is invented
in the browser; Express still validates current approved business configuration.

Only an explicit submit sends same-origin, no-store GET `/api/availability`.
The typed client validates the echoed dates/quantity, nonnegative integer count,
fulfillability consistency and literal provisional flag. It projects only the
documented result fields, rejecting malformed or mismatched responses. No quote,
reservation, payment, cookie/session or inventory hold is created by the form.

The UI gives Indonesian feedback for initial/loading, 2/1/0, invalid input,
400/404/409/503 and network/unexpected errors. Zero availability does not imply
all units were booked: maintenance, condition and physical restrictions also
contribute. A quantity-two request with one eligible unit offers a smaller quantity
or different date; it never claims partial booking success. #35 adds a link to
the checkout form for a currently fulfillable result, carrying only validated
calendar/quantity preferences. It does not enable payment or guarantee a hold.
The persistent notice states that checking does not hold stock and results can
change.

## Stale and recoverable state

Mode/date/quantity edits synchronously abort the outstanding request, advance a
sequence marker and remove the old count. A late response cannot restore it,
even if abort is ignored. The decoder also rejects responses for another period
or quantity. Hiding the document invalidates a visible result or in-flight request;
unmount aborts it. Counts are not persisted in storage or carried into checkout;
only date/quantity preferences may be transferred by the #35 link. 409 and other
failures retain safe input and offer explicit recheck; raw backend messages are
never displayed.

Availability itself does not request a quote; #35 owns checkout quotes. Package
controls remain #91. Future package selection must use the same invalidation boundary and
standing pool. The form cannot infer package prices or accessory stock.

## Accessibility and presentation

Controls have labels, a semantic mode fieldset/radio group, visible focus and
44px minimum targets. Invalid local input is associated using `aria-invalid` and
`aria-describedby`; submit focuses the affected field. A persistent polite,
atomic status region announces loading/results/recovery. The pending button
prevents duplicate submits while inputs remain editable to cancel stale work.
Native radio keyboard navigation and Enter submission are supported. Responsive
grids stack without horizontal overflow from 320px through desktop. Native date
presentation follows the browser locale; normalized transport remains ISO dates.

The established clean cream/brown visual direction remains, using a bordered
white planning card and small local result variants. No unapproved brand asset,
price, contact or production availability is seeded.

## Production gate and verification

The actual #30 API still returns `503 BUSINESS_CONFIGURATION_REQUIRED` when
operational approvals in #12 are missing. This renders the unavailable/retry
message, never a demo count or a booking claim. Form controls remain usable for
validation and recheck. Production scheduling is not enabled by this issue.

Five unit tests cover inclusive calendar normalization, leap/year boundaries,
invalid dates/counts, safe response decoding, exact cancellable GET transport and
status-only recovery. `npm run check` runs these with the existing suites.
`npm run smoke --workspace fe` includes the browser availability journey in the
production server plus existing production/development and UI regression checks.
It tests initial/loading/2/1/0/error states, delayed/out-of-order responses, edits,
keyboard focus and radio navigation, no-hold copy, 409/recheck preservation,
hidden-page invalidation and mobile/desktop overflow. HTTP fixtures are isolated
Playwright routes, not production feature flags or real stock evidence.

For optional visual review, set `AVAILABILITY_SCREENSHOT` to a local filename
prefix; the browser test writes `_desktop.png` and `_mobile.png` using synthetic
responses and an Indonesian locale. These screenshots do not approve production
stock or commercial policy. Local Windows smoke may use the existing
`PLAYWRIGHT_CHANNEL=msedge`; CI installs its pinned Chromium. See STYLING/README
for stopping the checkout's `next dev` before build/smoke, then restarting it.
