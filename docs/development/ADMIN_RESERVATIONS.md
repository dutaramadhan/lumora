# Admin reservation commands (#48)

Implements PRD FR-07, BR-06 and BR-11 in Express. [Admin reservation screens #50](ADMIN_RESERVATION_UI.md) are implemented;
[read models #49](OPERATIONAL_QUERIES.md) now provide
list/detail/calendar data. This command boundary reuses checkout validation,
backend quote/snapshot persistence and the shared Product-locked allocator.

## Protected contracts

All routes require active Admin/Owner session, JSON, same-origin CSRF and
`Idempotency-Key` (32–128 letters/digits/underscore/hyphen; UUID accepted).
Keys are actor-scoped across these commands: changing action, booking ID or
normalized payload returns `409 IDEMPOTENCY_KEY_REUSED`. Fresh session, CSRF and
role are rechecked after acquiring Product, including replay. Unpaid-approval
replay still requires current Owner authority.

| POST path under `/api/admin`                | Body                                                            | Result                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `/reservations`                             | `{booking: <existing checkout input>, reason}`                  | 201 new / 200 replay; approved terms/backend quote, atomic 30-minute hold, no Snap or invented receipt of money |
| `/reservations/:id/reschedule`              | `{version, rental_start, rental_end, reason, policy_reference}` | 200 command receipt; atomic operative date/version change and shared reallocation                               |
| `/reservations/:id/cancel`                  | `{version, reason, policy_reference}`                           | 200; recorded policy/reason, eligible future allocations released, no refund implication                        |
| `/reservations/:id/approve-without-payment` | `{version, approved: true, reason, policy_reference}`           | Owner only; 200 after original safe HELD set confirms, no money credited                                        |

Creation's nested `booking` follows the checkout contract: name, WhatsApp, event
date, fulfillment, DP/FULL choice, current accepted terms UUID, positive integer quantity and
half-open Jakarta dates. Notes/email remain optional. Delivery requires region,
address and offset-aware preferred time. The admin editor requires an approved package and uses its quote endpoint. The create command preserves the selected package revision and contents with the server-calculated price. Stale and archived package selections are rejected for new commands. Previously recorded commands can still replay under the original key. Legacy requests without a package can use an explicit existing base rate when present. Client price/status/unit IDs, override
flags and other extra fields are rejected. Stale terms return
`409 TERMS_VERSION_CONFLICT`; missing approved configuration fails closed.
Actual money is recorded separately via [manual finance](MANUAL_FINANCE.md).

Response: `{data:{is_command_receipt:true,reservation:{...}},meta:{request_id}}`.
The reservation contains ID/code, status/version, operative period, quantity,
original terms version, UTC hold expiry and selected unit IDs/states. Contact,
address, notes, credentials and provider capabilities are omitted. This is an
immutable **command result**, not a current projection: replay returns the old
result even after later booking/payment changes. Use scoped read APIs for current
truth. All responses are private/no-store.

Existing agreements require positive integer `version`; stale values return
`409 RESERVATION_VERSION_CONFLICT`. Reason is nonblank, at most 500 characters;
policy reference is nonblank, at most 200. Invalid/unknown fields return 400.

## Safety and policy boundaries

- Product locks precede fresh authority/key/reservation/ordered unit checks.
  Eligibility is rechecked after waits; quantity two commits or rolls back
  together. No provider calls occur inside the transaction.
- Operative start must be today or later in Asia/Jakarta. This conservative edit
  boundary grants no handoff/hour/end-day reuse permission. Actual handoff, return
  or inspection evidence is never erased/reassigned, even by Owner.
- Pre-handoff AWAITING_PAYMENT/CONFIRMED/PREPARING/READY are eligible states;
  terminal/past/physical changes return 409 INVALID_STATUS_TRANSITION. Awaiting
  approval/date changes require a live original hold and return 409 PAYMENT_EXPIRED
  otherwise. Allocation/confirmation rechecks the deadline; it is never extended.
- Unsettled/unverified gateway attempts, review funds and pending refunds block
  reschedule/unpaid approval with 409 PAYMENT_REVIEW_REQUIRED. Money stays separate
  from operational status. Unpaid approval confirms only the original HELD set;
  it cannot bypass maintenance/damage/safety or invent payment credit.
- **OPEN DECISION #12:** commercial reschedule prices/fees/amendment policy remain
  unapproved. Normal startup supplies no reschedule policy and returns
  503 RESCHEDULE_POLICY_REQUIRED. Disposable tests and the marked local sandbox
  alone inject a SYNTHETIC same-duration/no-price-change fixture; production
  rejects it. Duration changes return 409 RESCHEDULE_POLICY_REQUIRED. Original
  pricing/terms/contact snapshots, event date, delivery details, expected deposit
  and actual money stay unchanged. This endpoint amends only operative rental
  dates; it does not move the event/delivery appointment or authorize fees.
- Manual creation and unpaid approval retain the allocator's scheduling gate:
  503 BUSINESS_CONFIGURATION_REQUIRED without policy, 409 INVENTORY_NOT_AVAILABLE
  for unsafe stock. The synthetic fixture does not enable production allocation.
- Cancellation records the operator's applicable policy reference alongside the
  original terms version and requires nonempty snapshotted cancellation terms.
  Shared `cancelFuture` releases the whole eligible future set without new
  scheduling permission. Paid money/refund requests stay unchanged. Pending
  provider capability is not asserted cancelled: later genuine money enters
  PAID_NEEDS_REVIEW. Refund/provider recovery remain separate explicit workflows.

## Persistence, rollout and verification

Apply reviewed migration `202611080007_admin_reservations.sql` with the existing
`npm run db:migrate --workspace be` workflow before backend restart; runtime does
no DDL or seed. Append-only `reservation_events` retain actor/action/reason/policy
and bounded before/after operative/unit state; `reservation_command_keys` retain
actor-scoped digests and immutable result. A redacted activity marker commits in
the same transaction. Audit failure rolls back customer/agreement, units, dates,
status, history and keys. Down refuses populated history or unknown future tables;
use forward repair. No private contact is copied into command/event projections.
Manual creation also namespaces the reused checkout persistence key as
`admin_reservation_v1`, with an actor-derived digest; guest replay cannot retrieve
an Admin command through the public checkout scope.

Run `npm run check`, `npm run test:db --workspace be`, and both workspace smoke
commands. `admin-reservation.integration.test.ts` exercises real disposable
PostgreSQL/HTTP: migration rollback/replay/down, holds/quotes/keys, authority/CSRF,
original-unit Owner approval, physical/expired holds, immutable paid reschedule
and cancellation, late money review, public/Admin last-unit contention,
maintenance/reschedule races, fresh authority after Product waits and atomic
audit rollback/retry. Provider responses are controlled fixtures. No commercial
approval, finished Admin UI, deposit movement or automatic refund is claimed.
