# Operational reservation queries (#49)

Express now serves protected reservation list/detail, unit calendar and dashboard
queries for PRD §7 / FR-08. The commands remain [#48](ADMIN_RESERVATIONS.md), Admin
[reservation/calendar UI #50](ADMIN_RESERVATION_UI.md) and dashboard UI #57 use these reads. There is no new
migration, business write, provider call, deposit ledger or operational event API.

The later [deposit ledger #55](DEPOSITS.md) is a dedicated private endpoint.
These list/detail projections remain expected-only with null actuals and
`available:false`; their reason is now `DEPOSIT_LEDGER_SEPARATE_ENDPOINT`.

## Access and consistency

All four GET routes require an active Admin/Owner cookie. Anonymous and booking
customer sessions cannot access them. Each read independently rechecks live
user/role/session/CSRF identity and holds shared authority locks during one
REPEATABLE READ transaction. Status, unit assignments, payment views, history and
aggregates therefore come from one database snapshot. GET needs no mutation CSRF
header; the authenticated session's current CSRF identity is still checked.
Responses use the existing `{data,meta:{request_id}}` envelope, private/no-store.

No inventory lock or assignment is acquired by these queries. Dashboard stock
uses the allocator's **same eligibility SQL and scheduling validator** on the read
snapshot and is explicitly provisional. It cannot authorize a hold/handoff. Every
later command still locks Product and rechecks current truth. Normal startup has
no approved scheduling configuration (#12); available-today is unavailable/null,
not a fabricated zero. Only the marked local sandbox/disposable tests inject the
existing synthetic policy. Production rejects synthetic stock eligibility.

## Routes and filters

| GET under `/api/admin` | Query                                                                                                            | Bound / ordering                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `/reservations`        | optional `status`, `payment_state`, `booking_code`, `name`, `whatsapp`, `unit_id`, paired `start`/`end`, `after` | newest 25 by creation instant + UUID; `next_cursor` or null                             |
| `/reservations/:id`    | optional `timeline_after`                                                                                        | detail + latest 50 timeline entries; independent timeline cursor                        |
| `/calendar`            | required `month=YYYY-MM`, optional `unit_id`, `after`                                                            | chronological 100 entries by start date + kind + UUID; resource lanes and `next_cursor` |
| `/dashboard`           | no query fields                                                                                                  | actual Jakarta business date/month and bounded daily task lists                         |

All query values are scalar; duplicates, nested/unknown fields, invalid states,
UUIDs, dates and cursors return 400. Missing detail/unit IDs return 404. Calendar
months cover years 1000–9998. List periods are half-open, valid calendar dates;
the filter uses overlap, not containment. `payment_state` is the independent
UNPAID/PARTIALLY_PAID/PAID/OVERPAID aggregate, not a reservation/provider status.
Code and normalized WhatsApp filters match exactly. Name is a bounded literal
case-insensitive substring: `%`/`_` are not wildcards. Unit filters match the
retained assignment history, including released assignments in the reservation
list. Calendar has its own active/history rules below.

Opaque keyset cursors include the full normalized filter scope; changing filters,
month or detail booking invalidates the cursor. Timeline ties include kind and
UUID so equal instants across source tables cannot drop/duplicate entries. These
are pagination positions, not authorization capabilities. GET authentication is
required on every page. Across separate page requests, current records may change;
refresh from the first page after mutations for a new current view.

## Reservation projections

List rows include ID/code, customer **name only**, current status/version/period,
quantity, fulfillment, allocated unit IDs/codes/states and exact rental total,
net paid, outstanding, unresolved funds and aggregate payment state. No bulk phone,
email, delivery address or notes are projected. All money stays integer-rupiah
strings; UUIDs/timestamps never become browser payment authority.

Detail adds authorized booking-time name/WhatsApp/email, event, delivery address
and preferred time, original pricing/terms snapshot, current unit conditions and
handoff/return/inspection timestamps. It reuses the actual payment summary view,
including pending/review attempts and verified refunds. A profile edit does not
rewrite contact evidence, and rescheduled operative dates do not overwrite the
original quoted dates. Gateway capabilities, transaction identities, raw provider
payloads, signatures, session secrets and private evidence contents are absent;
existing protected payment/media APIs own those workflows.

Timeline combines original booking creation, reservation command events (with
reason/policy and before/after), normalized payment events and reservation activity
markers. An activity marker and its detailed command are distinct evidence kinds;
they are not additional mutations or money. No raw log/provider payload is exposed.

Deposit is independent: `available:false`, original `expected_amount`, null actual
state/collected/used/refunded and `DEPOSIT_LEDGER_NOT_IMPLEMENTED`. Zero expected
deposit still does not assert a zero actual liability. #55 owns its actual ledger
and subsequent projection integration; these queries never manufacture receipts.

## Calendar semantics

The requested month is `[first day,next month's first day)` in Asia/Jakarta.
Overlapping bookings keep their real full period, even if they began in the prior
month, and have one entry per assigned physical unit. Cancelled/expired bookings
and RELEASED assignments are excluded; retained completed/cleared history may
appear in its period. ACTIVE maintenance is a separate kind with reason/actor.
Unit lanes include actual condition/activation and unresolved physical history
across all dates, so an overdue uninspected unit cannot disappear from context
merely because its scheduled rental is outside the displayed month.

`is_availability:false` and `physical_readiness:NOT_ASSERTED` apply to every page.
A blank lane, GOOD global condition or calendar date alone cannot promise a safe
handoff. Use the shared availability/command flows for current stock decisions.

## Customer directory and rental history (#59)

`GET /api/admin/customers` accepts optional `name`, `whatsapp` and `after`.
Name uses a literal case-insensitive substring. WhatsApp uses the same exact
normalization as checkout and returns one profile for equivalent formats.
The directory returns `{items,next_cursor}` with customer ID, name, normalized
WhatsApp, optional email and creation time. `GET /api/admin/customers/:id/history`
returns `{customer,items,next_cursor}`. History items contain reservation ID,
code, status, period, quantity, fulfillment method and creation time.

Each page has at most 25 rows. The cursor is bound to normalized search filters
or the selected customer ID. Both routes recheck Admin or Owner authorization
inside the read transaction. Responses use private no-store caching. Keep
contact query strings out of reverse-proxy access logs. Registration and profile
mutation are outside this read API. The #60 customer workspace uses these reads
after session verification. Contact filters stay in memory and travel only in
the protected API request, while links use customer and reservation IDs.

## Dashboard sources

The Admin home fetches this projection after session verification. Cards open
the relevant operational workspaces and task rows link directly to the booking's
handoff or return record. The screen distinguishes missing scheduling policy,
empty task lists, and invalid or unavailable sections. Cash amounts retain
integer rupiah precision and review funds remain separate from rental receipts.

The database anchors server time, business date and calendar month in
`Asia/Jakarta`; bounds are converted to UTC for movement filters.

| Field                       | Source / meaning                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `available_today`           | same allocator policy/eligible query for `[today,tomorrow)`, provisional; unavailable/null when policy is missing                                |
| `on_rent_units`             | distinct units with actual handed_over_at and no returned_at, regardless of a stale booking status or scheduled end                              |
| `future_bookings`           | operative start after today; status AWAITING_PAYMENT/CONFIRMED/PREPARING/READY/ON_RENT                                                           |
| `awaiting_payment_bookings` | persisted AWAITING_PAYMENT bookings, including unresolved/elapsed holds until their owning workflow resolves them                                |
| `pending_payment_attempts`  | actual PENDING payment rows; a hold-only manual booking is not a fabricated provider attempt                                                     |
| `overdue_units`             | distinct handed-over/unreturned units whose exclusive period end precedes today                                                                  |
| `monthly_cash`              | verified PAID receipt amounts by received_at, VERIFIED refund amounts by refunded_at, separately reported review receipts/refunds; exact strings |
| `today_tasks`               | per-unit planned handoff/return/delivery rows, up to 25 each with actual total_count, booking/unit IDs/codes and applicable preferred time       |

Monthly `rental_receipts` is gross actual rental cash received in the month;
`rental_refunds` uses the refund's own movement month even when its original receipt
was earlier. `net_rental_cash = receipts - refunds` can be negative. Current
PAID_NEEDS_REVIEW receipts/refunds are shown separately as review money, not rental
credit. Cancellation does not hide a receipt or imply a refund. Classification
reflects the current verified ledger, not an immutable month-close accounting book.
Expected/actual deposits, damage, expenses, profit and full cash reports are not
invented or included. Admin/Owner can read the monthly dashboard aggregate per PRD
§7; Owner-only full financial reports remain separate #63/#64 permissions.

Task rows are unit schedules, **not trip counts or completed operations**. Handoffs
use the operative start date with confirmed/preparing/ready RESERVED units still
not handed over. Returns use unreturned actual handoff plus the exclusive end
date boundary. Deliveries use the agreed preferred time's Jakarta date and eligible
pre-handoff delivery bookings. `basis` distinguishes OPERATIVE_START_DATE,
EXCLUSIVE_END_DATE_BOUNDARY and AGREED_PREFERRED_TIME. Rental boundaries do not
approve actual return appointments, hours, end-day reuse or late fees (#12).
`is_schedule:true`, `operational_events_available:false` and
`deposit_ledger_available:false` prevent these plans from implying completed
delivery/return records; #52/#54/#55 own those writers and later integration.

## Verification

Run `npm run check`, `npm run test:db --workspace be`, and both workspace smoke
commands. Twelve new real PostgreSQL/HTTP tests cover scoped pagination and equal
timestamp ties, literal/exact filters, private snapshot detail, month overlap and
maintenance, bounded calendar history, per-unit physical/scheduled KPIs, delivery
timezone/handoff behavior, real pending/review distinctions, UTC/Jakarta month
boundary refunds, integers beyond Number safety, policy gates, role/session denial
and a concurrent payment that cannot produce mixed old/new detail projections.
Provider success in these tests is a controlled fixture; no live provider claim
or production business approval is made.

## Dashboard layout (#160)

The four dashboard metrics use future reservations, overdue physical units,
currently rented physical units, and net verified rental cash for the Jakarta
month. The dashboard does not sum distinct kinds of attention records into a
single total. Review funds use the month-to-date amounts in the existing
payload. They and deposits stay outside recognized rental receipts.

Attention lists overdue units, review funds and pending payments by source.
The schedule preserves the operative start, requested delivery time and
exclusive end-date bases. Unit links go to the existing fulfillment or return
detail. Each section distinguishes a genuine zero from missing data. The admin
sidebar groups existing routes and retains Owner-only visibility on desktop
and in the mobile dialog.
