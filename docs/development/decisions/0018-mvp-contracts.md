# MVP API and persistence contract baseline — issue #18

Status: technical implementation baseline for review in #18. Merging this decision
accepts the technical contracts below; it does not implement business endpoints or
approve commercial policy. PRD remains the business source of truth. Existing
HTTP health/404 behavior is unchanged until the owning implementation issue adopts
the business response contract.

## 1. Scope and decision ownership

- Preserve the non-versioned `/api/*` minimum routes in [API §2](../../API.md#2-prd-mandated-minimum-endpoints).
  Express is authoritative; Next.js renders and consumes APIs only.
- Owner clarification in the development chat on 4 November 2026: **event notes are optional**.
  PRD FR-03 and DESIGN §4.6 are synchronized. This approval does not resolve any
  other item in [#12](https://github.com/dutaramadhan/lumora/issues/12).
- Technical decisions here unblock the scoped schema/auth/API implementations.
  Unapproved business parameters remain null/unpublished, with affected live
  commands disabled. Synthetic test fixtures are never commercial defaults.
- Retain the PRD reservation/payment/condition/deposit states. Allocation states
  and support tables below are internal engineering choices, not new customer
  reservation statuses. Mandatory MVP work is not deferred.

## 2. JSON, money, dates and errors

Business success: `{ "data": ..., "meta": { "request_id": "..." } }`.
Business failure: `{ "error": { "code": "...", "message": "...", "details": {} },
"meta": { "request_id": "..." } }`. Messages are safe Indonesian UI text; clients
branch on codes. `details` may contain field errors but no stack, raw provider
payload, SQL, credential, session token or customer enumeration hint. Generate
request IDs server-side; do not trust arbitrary client text as a log identifier.

| Type              | Contract                                                                                 | Examples / rejection checks                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Monetary amount   | Integer rupiah stored as PostgreSQL BIGINT; JSON uses a canonical decimal **string**     | `"0"`, `"9007199254740993"`; reject JSON floats/numbers, separators, exponent notation, leading zeros and values above signed BIGINT max |
| Positive movement | Same encoding, strictly greater than zero                                                | Deposit/payment/refund movement cannot be negative or zero                                                                               |
| Signed adjustment | Signed canonical integer string only on explicitly documented approved-adjustment fields | No implicit discount/promotion approval; `-0` is invalid                                                                                 |
| Quantity/count    | JSON integer within the endpoint's documented range                                      | Booking quantity 1–2; no money in numeric count fields                                                                                   |
| Rental/event date | Valid Gregorian `YYYY-MM-DD` string                                                      | Do not convert local dates through JS Date or UTC midnight; `[start,end)` is Asia/Jakarta                                                |
| Event instant     | Input has explicit timezone offset; output UTC ISO-8601 with up to six fractional digits | Preserve `2026-11-04T00:00:00.123456Z`; do not silently truncate microseconds                                                            |
| Identity          | UUID strings for internal entities; opaque unique booking/provider codes                 | Codes never substitute for authorization                                                                                                 |

The BIGINT upper bound is `9223372036854775807`; nonnegative amounts use
`^(0|[1-9][0-9]*)$` plus an exact BigInt bound check. SQL parameters accept exact
integer strings; calculations use BigInt, followed by explicit decimal-string
serialization. Do not change global `JSON.stringify` or Number behavior. Current
pg scalar TIMESTAMPTZ text must be explicitly normalized by future DTO mappers
without passing through a millisecond-only JS Date. This changes only the proposed
business DTO format; no existing business endpoint exists to migrate.

| HTTP | Stable business code / use                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 400  | `INVALID_REQUEST`, `INVALID_RENTAL_PERIOD` — field/period validation                                                                       |
| 401  | `AUTHENTICATION_REQUIRED` — absent, expired or revoked protected context                                                                   |
| 403  | `ACCESS_DENIED`, `CSRF_INVALID` — role/origin/token failure                                                                                |
| 404  | `NOT_FOUND` — missing/inaccessible resource; lookup mismatches stay generic                                                                |
| 409  | `INVENTORY_NOT_AVAILABLE`, `INVALID_STATUS_TRANSITION`, `PAYMENT_EXPIRED`, `IDEMPOTENCY_KEY_REUSED`                                        |
| 429  | `RATE_LIMITED` with retry guidance, never the submitted secret identifiers                                                                 |
| 502  | `PAYMENT_PROVIDER_UNAVAILABLE` — failed/ambiguous provider initiation                                                                      |
| 503  | `BUSINESS_CONFIGURATION_REQUIRED` or `PAYMENT_VERIFICATION_UNAVAILABLE` — unavailable approved configuration or authoritative verification |

`INVALID_RENTAL_PERIOD`, `INVENTORY_NOT_AVAILABLE`, `PAYMENT_EXPIRED` retain their
exact spelling. Error classification follows the attempted command, not a generic
status mutation. A provider webhook follows its required acknowledgement/retry
protocol instead of being forced into a browser error envelope. `/api/health`
and the current minimal foundation 404 are documented compatibility exceptions.

## 3. Collections and command contracts

- Admin lists accept `page` (default 1) and `page_size` (default 20, max 100).
  Reject invalid/out-of-range integers. Return `data.items` and
  `meta.pagination = { page, page_size, total }`. Stable ordering is
  `created_at DESC, id DESC` unless the specific list documents otherwise; sort
  and filter values are allowlisted, never interpolated SQL. Calendar queries
  use an explicit bounded date interval rather than silently paginating away
  visible events; exact maximum interval is specified in the calendar issue.
- Adopt the Admin command paths in API §7 as the route baseline. State changes
  use explicit command POSTs, not arbitrary reservation/payment status PATCHes.
  An invalid transition returns 409. Financial/status commands record actor,
  time, reason where required and a redacted audit record in the same transaction.
- Product editing, uploads, users, damage repair and refund route details remain
  owned by their focused issues; they must use these common boundaries. Do not
  create a generic CRUD surface that bypasses business services.
- Checkout accepts the nested customer/event/fulfillment structure in API §5,
  DP/FULL choice and `accepted_terms_version`. Notes and email are optional;
  delivery address/preferred instant and terms consent are required as in PRD.
  Omitted/null/empty notes normalize to null before request hashing/storage;
  nonempty notes are strings with outer whitespace trimmed, not invented text.
  Reject client-supplied authoritative prices/payment state/unit assignment.
  No event-date/rental-date relationship or pickup status skip is invented.
- `Idempotency-Key` is required for public checkout and retriable money/inventory
  creation commands (the owning endpoint documents its scope). Persist unique
  `(command_scope, key_digest)`, canonical request digest and reservation/result
  reference. Reuse with the same normalized request returns its recorded result;
  changed payload returns 409. Keys are high-entropy opaque client values and
  are redacted in logs; they are not booking access proof. Never purge/reuse keys
  while associated inventory or money reconciliation is unresolved. Retention
  beyond operational safety is part of the unresolved data-retention decision.
- Repeated provider initiation uses a persisted attempt/order ID and reconciliation
  before any replacement attempt. Different FINAL/DP attempts have different IDs.
  A failed or ambiguous request cannot be turned into a fresh charge by retrying
  the same public command. Provider network calls never hold DB locks.

## 4. Sessions, CSRF and authorization

Use opaque 32-random-byte CSPRNG session IDs, stored as SHA-256 digests in PostgreSQL;
do not put booking data/roles or bearer tokens in URLs/localStorage. Use separate
Admin and booking session tables and cookies (`lumora_admin`, `lumora_booking`).
Cookies are host-only (no Domain), Path=/, HttpOnly, SameSite=Lax and Secure in
production HTTPS. Local HTTP development is an explicit non-production exception.
Admin absolute lifetime is 8 hours; booking-context lifetime is 15 minutes. These
are security defaults, not rental/payment deadlines. Expired/revoked rows never
authorize a request; rotate IDs on login/scope changes and delete/revoke on logout.
Reload active user/role from the backend so role changes do not rely on stale
client/session claims.

After code **and normalized WhatsApp** verification, lookup establishes a context
for exactly that reservation and returns only its public-safe data. Verification
of a second booking replaces that browser's booking context. Failures use the
same status/message for wrong code/phone; throttle attempts. Prefer canonical
E.164 storage; the lookup/customer issue defines and tests local/international
input normalization without confusing service-region policy with phone syntax.

Adopt supplementary `GET /api/booking/:reservationId` for authenticated status
refresh/polling and CSRF-token recovery. It returns the same redacted booking
projection plus the scoped CSRF token, with private no-store caching. The verified
booking context must match the requested ID; a different/unknown booking returns
generic NOT_FOUND without revealing whether it exists. Missing/expired context
returns AUTHENTICATION_REQUIRED. This transport route supports the PRD status flow
and does not replace paired lookup or create customer accounts.

Authenticated sessions store an independent CSPRNG synchronizer CSRF token.
`GET /api/admin/me`, scoped booking GET and the successful paired-lookup response
return its `csrf_token` with private no-store caching. Mutating session requests
require matching `X-CSRF-Token` and exact configured public Origin (Referer origin
fallback if Origin is absent; fail closed if both are absent/mismatch). Compare
against configured external origin, not arbitrary forwarded Host values. Do not
enable permissive cross-origin credential CORS. SameSite alone is insufficient.
Initial public login/lookup use JSON-only requests, exact origin checks and rate
limits before creating any authenticated context; they do not reuse a victim's
existing cookie as authority. Provider webhooks are separately authenticated and
do not require browser Origin/CSRF headers. No CSRF/session token is logged.

| Actor                     | Allowed scope                                                                                                   | Required denial / proof                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Guest                     | Published product, provisional availability, public checkout and paired lookup                                  | Cannot list customers or read a booking from code alone                                 |
| Verified booking customer | Own redacted status and permitted own final payment                                                             | Different reservation ID is inaccessible; cookie alone cannot mutate without CSRF       |
| Admin                     | Operational reservations, manual receipts, fulfillment/return/damage/deposit, authorized customer/expense views | Owner settings/users/pricing/reports and unpaid-confirmation override denied by default |
| Owner                     | Admin capabilities plus product/settings/users/finance and unpaid override                                      | Reason/approval audited; no bypass of unit safety even with Owner role                  |
| Midtrans                  | Verified provider event/status only                                                                             | No Admin/session authority; order/merchant/amount/fraud/state verified server-side      |

Explicit per-user permissions for owner-only finance/settings are not implemented
implicitly; default deny until the owning access-control issue documents a grant.
IDOR, expired-context, CSRF, role change and generic-lookup tests are required in
#19/#20/#33/#42/#65. Technical guidance:
[OWASP sessions](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html),
[OWASP CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

## 5. Persistence, snapshot and refund records

- Existing foundation: `lumora` application schema, `public.schema_migrations`,
  pg/SQL migrations. Qualify domain SQL with `lumora`. UUID/FK/unique/money/date
  checks and indexes are added in their owning schema issues, not this decision.
- Add `admin_sessions` (user FK, unique session digest, CSRF token, created/expires,
  revoked time) and `booking_sessions` (reservation FK, corresponding digest/CSRF/
  expiry fields). Keep separate access scope; tokens/phone evidence are redacted.
- Persist exactly `quantity` distinct ReservationUnit rows. Internal allocation
  phases are HELD, RESERVED, HANDED_OVER, RETURNED_PENDING_INSPECTION, CLEARED,
  RELEASED. Return/inspection clearance is per unit and does not replace rental
  intervals, condition flags or immutable operational evidence.
- Pricing/policy snapshots are immutable versioned JSONB, including a
  `schema_version`, approved configuration/terms version IDs, integer-string
  components, rental total, DP amount, expected deposit and fulfillment basis.
  Never store a changing outstanding balance as immutable agreement truth;
  derive it from actual verified receipt/refund records. Later settings edits
  never rewrite past bookings. Preserve the original snapshot on reschedule;
  owner policy must govern any documented adjustment/amendment before charging.
- Payment attempts have unique provider order IDs; provider transaction IDs and
  stable normalized event digests support deduplication. Duplicate notifications
  cannot add receipt amounts; transport retries and provider out-of-order state
  are represented in bounded redacted event history, not erased silently.
- `payment_refunds` is a separate ledger: original payment FK, unique command/
  provider refund reference, amount, source/status, actor/approval/evidence and
  verification timestamps. Only verified refunds reduce net rental paid; a
  reservation cancellation does not create a refund. Pending/failed requests do
  not reduce receipts. Serialize receipt/refund updates on the booking/payment
  records; verified refunds cannot exceed the referenced received amount.
- Actual deposit movements remain a separate positive-amount ledger, with
  `used + refunded <= collected` enforced transactionally. Excess damage is a
  separate receivable; it is not a negative deposit or extra rental receipt.
- `PAID_NEEDS_REVIEW` records real verified money even when no safe booking exists.
  Finance must expose it as an unresolved received-funds category/reconciliation
  item, not silently omit it or pretend it is a confirmed rental receipt. Final
  classification follows recorded review/refund/rebooking, without double count.

## 6. Lock order and reconciliation race

All inventory writers use one shared service/lock protocol, including public/Admin
holds, maintenance/condition changes, rescheduling, cancellation/release, inspection
clearance and payment confirmation/rebooking. Lock Product rows first in UUID order
(one product in MVP), then command idempotency rows if applicable, Reservation rows
in UUID order, InventoryUnit/ReservationUnit rows in deterministic unit/ID order,
and Payment rows in ID order where needed. Re-read conflict/state/physical eligibility
after locking; never claim a unique row constraint alone prevents date overlap.
Money-only operations may lock booking/payment rows without a Product lock, but
must never subsequently acquire an inventory lock in that transaction. Retries of
deadlock/serialization errors repeat the entire idempotent command and are bounded.

Expiry/confirmation must not race a provider call or rely on a stale response:

1. Record the attempt/reconciliation version and snapshot under short ordered locks;
   do not release inventory or mark a booking expired from an unverified pending
   attempt. Commit before the provider Status API call.
2. Fetch authoritative status outside DB locks, with timeout/retry-safe handling.
3. Reacquire the same ordered locks and re-read booking, attempts, versions and
   inventory. If another webhook/command changed them, discard stale work and
   reconcile against current truth. A known paid/confirmed booking cannot be
   expired by an older unpaid response.
4. Once provider-unpaid expiry and safe release are established, mark EXPIRED and
   release the concrete allocation atomically/idempotently. Cancelled/expired
   reservations never retain live date allocations. All quantity-2 mutations are
   atomic where the PRD requires them.
5. Verified money after an expired/unsafe booking becomes PAID_NEEDS_REVIEW, never
   an automatic confirmation or replacement allocation. A manual rebook calls the
   shared allocation service again; explicit verified refund is a separate command.
6. A timeout/unknown provider response is not proof of nonpayment. Fail the current
   verification/release command safely and expose/retry the unresolved case; never
   resurrect or silently sell uncertain inventory. This is not an advertised
   extension of the exact 30-minute customer hold. The permitted duration/escalation
   and release authority during a provider outage remains an owner-dependent
   OPEN DECISION below before the affected payment workflow is enabled.

## 7. Explicit eligibility and remaining owner gates

| Scenario                                                                   | Contract / gate                                                                                                                                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Overlapping active allocation/maintenance, inactive or unsafe damaged unit | Reject allocation; no Owner/manual bypass                                                                                                                                            |
| Quantity 2, only one eligible unit                                         | Reject with INVENTORY_NOT_AVAILABLE; no partial hold                                                                                                                                 |
| Prior unit overdue or returned but inspection not cleared                  | Cannot perform later handoff; unresolved safety blocks affected allocation decisions                                                                                                 |
| Prior rental still underway but scheduled to end before future booking     | OPEN DECISION #12: precise future-allocation versus physical-return policy; do not infer permission from date arithmetic                                                             |
| Adjacent half-open periods / early return                                  | Date overlap formula is fixed; actual end-day reuse/hours/buffers require owner approval before advertising handoff eligibility                                                      |
| Both units return at different times                                       | Reservation-level return cannot hide the outstanding unit; individually inspected serviceable units can clear independently under scheduling policy                                  |
| Pickup wants to skip PREPARING/READY                                       | Owner 9 Nov 2026: direct handover from CONFIRMED/PREPARING allowed; verified snapshot DP is sufficient. Other financial/physical gates remain. See [fulfillment](../FULFILLMENT.md). |
| Provider status unknown at 30-minute deadline                              | OPEN DECISION #12: bounded escalation/release policy; PAY-05 verification and safe allocation are mandatory                                                                          |
| Verified funds with disputed timing around deadline                        | OPEN DECISION #12: authoritative paid-time/cutoff interpretation; unsafe/expired cases always review under BR-07                                                                     |
| Reschedule price/fee change, cancellation/refund, damage settlement        | OPEN DECISION #12: published policy and approval; no fabricated rates/automatic refund                                                                                               |
| Event date relative to rental range                                        | OPEN DECISION #12: any extra relationship restriction; valid date/required event field alone does not invent this policy                                                             |

Other #12 gates remain real prices/deposits/delivery areas, operation windows/lead
time, payment-method expiry compatibility/balance deadlines, image/spec/contact
rights and approved legal texts. Retention/evidence/storage limits require explicit
technical/product decisions in their owning issues before production. Do not turn
any of these blanks into a production default.

## 8. Implementation proofs owned by later issues

| Contract                      | Required proof / issue                                                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Money/date/instant encoding   | Boundary/round-trip fixtures in #25/#28/#38; reject rounded/numeric money; preserve fractional UTC instants                                         |
| Sessions/authorization/errors | #19/#20/#33: role/scope/expiry/CSRF and generic mismatch tests; #65 adversarial review                                                              |
| Locking/availability          | #29/#31/#32/#37: real cross-connection last-unit contention, Admin/maintenance races, quantity-2 atomicity, inspection and approved-buffer fixtures |
| Payment/refund/expiry         | #39/#40/#41/#42/#43/#44/#47: duplicate/out-of-order/forged/late events, stale reconciliation versions, provider outage and unique final attempt     |
| Operations/deposit            | #48/#52/#54/#55/#58: safe transitions, partial returns, repair, manual approval and concurrent non-overdraw                                         |

This issue validates documentation links, JSON examples, requirement preservation
and the existing CI. The rows above are future required implementation tests, not
claims that business behavior has been implemented or tested here.
