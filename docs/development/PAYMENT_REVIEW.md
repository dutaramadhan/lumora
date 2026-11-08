# Payment review case resolution (#44)

Implements PRD BR-07, PAY-05/06 and AC-06/08. A case joins the **original
reservation** with its existing receipt/refund/worker evidence. Financial review
state remains independent of operational booking state. No money is erased or
transferred to a different agreement/customer.

## API and authority

All routes use the protected Express Admin router and existing **Owner-only**
finance boundary. Customer/booking cookies grant no authority. Responses use the
common envelope and `Cache-Control: private, no-store`; the UI remains #46.

| Route                                                         | Contract                                                                                                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/payment-review-cases?after=<UUID>`            | Fixed 25-item UUID-ascending page, `{items,next_cursor}`. Omit `after` initially. Both open and resolved cases remain visible.                  |
| `GET /api/admin/payment-review-cases/:reservationId`          | Booking code/dates/status/version, exact balance, local payment/refund IDs, units, normalized task/events, latest resolution and `state_token`. |
| `POST /api/admin/payment-review-cases/:reservationId/resolve` | Explicit Owner decision, JSON, matching Origin/Referer, `X-CSRF-Token`, UUID `Idempotency-Key`; 201 new, 200 replay.                            |

Command input: `{action,expected_token,approved:true,reason,policy_reference,
reference?,evidence_id?}`. Action is REFUND or REBOOK; expected_token is the latest
detail's 64-character state token. Reason is bounded to 500 characters; policy and
evidence references to 200, trimmed, nonempty single-line text. At least one
reference or unarchived private EVIDENCE media UUID is required. Unknown fields,
client money/status/actor/date/quantity and unpaid overrides are rejected.
Server identity/time and explicit approval document this decision. A free-text
policy reference does not publish global commercial policy or configure scheduling.

DTOs exclude contacts, provider order/transaction IDs, raw upstream bodies, Snap
capabilities, keys and session tokens. Detail returns the newest 50 normalized
events and `events_truncated`. Its optimistic token includes the **entire**
immutable non-REVIEW event history, even observations older than the displayed
page, plus current agreement, units, payments, refunds and reconciliation task.

## Case identity, closure and replay

Discover reservations with PAID_NEEDS_REVIEW receipts, REVIEW tasks, rejected/
ambiguous/failed payment events, review-required observations or prior resolutions.
Ordinary bookings are not fabricated as cases. There is no duplicated financial
ledger or discovery backfill. List reads use one repeatable-read snapshot and
fresh Owner checks; detail/commands use the shared Product transaction.

An immutable outcome closes exactly its resulting state digest. New receipts,
refunds, provider events, task or agreement changes reopen it; even new benign
observations conservatively require another look. Resolution-generated REVIEW
events are excluded to avoid self-reopening. RESOLVED means the financial outcome
matches the evidence, not that all operational work is complete. Latest decision
includes actor/reason/policy/evidence/time; private context retains original
payment/refund IDs and before/after unit assignments.

Changed state returns `409 REVIEW_CASE_CHANGED`: reload, review and explicitly
submit a new decision. Same key/body returns the original resolution ID without
another allocation or provider GET. Its response includes **current** case state,
so replay cannot hide newly reopened money. Changed body/reservation under that
key returns IDEMPOTENCY_KEY_REUSED. Keys are digest-only; rollback leaves no key
or outcome, allowing identical retry.

## Refund outcome

First use [manual finance](MANUAL_FINANCE.md) to explicitly request and verify
actual refunds. REFUND closure requires every verified receipt for this booking
to be fully covered by VERIFIED refund rows linked to that receipt. Partial or
pending refunds cannot close this full-return outcome. No entitlement, penalty or
forfeiture rule is invented. Original receipts/review classification remain;
remaining review funds become zero through verified refunds, not negative receipts.

This command sends no transfer/refund/cancellation, and does not cancel, expire,
release or confirm inventory. Any remaining allocation or worker REVIEW task stays
visible for its owning workflow (#41/#48). Financial closure does not establish
safe inventory release or dismiss an uncertain provider capability.

## Explicit rebooking

REBOOK deliberately reacquires the **same original agreement**, with original
dates, quantity, price and immutable contact/policy snapshots. AWAITING_PAYMENT,
EXPIRED or CONFIRMED before physical handoff are eligible, with start date not
before today in Asia/Jakarta. CANCELLED, operational/physical history, past or
amended periods are rejected; new dates/quotes remain #48. The original hold
deadline is unchanged: this is not an extension of the 30-minute hold.

PAID credit plus legitimate remaining review money after verified refunds must
meet the immutable initial-payment requirement. Unverified/uncertain attempts,
running reconciliation leases and pending refunds block both outcomes. Original
provider receipts require a fresh bounded authenticated Status GET **outside DB
locks**, matching merchant/order/transaction/method/exact amount/currency/fraud and
successful settlement or eligible accepted card capture. Refund/reversal,
challenge, mismatched, malformed, not-found or outage evidence cannot authorize
credit. Manual receipt authority remains its recorded staff verification.

After I/O, reauthorize current user/session/CSRF and recheck the entire state token
under Product → actor/session → Reservation → units → Payments → task locks. The
same shared allocator reacquires the **whole** requested set after fresh overlap,
maintenance, active/condition, buffer and return/inspection checks. CONFIRMED,
RESERVED units, PAID reclassification, task DONE/CONFIRMED, outcome, normalized
events and audit commit together. Allocation/audit failure rolls everything back.
No second receipt is inserted; refunds and deposit liabilities do not change.

**Production gate remains #12:** bootstrap supplies no synthetic allocator or
approved scheduling shortcut. Rebooking fails closed until the shared allocator
has approved operational scheduling support. Tests inject explicitly synthetic
fixtures in disposable databases. Recording a completed full-refund outcome does
not calculate entitlement or approve new commercial policy.

## Persistence, errors and checks

Migration `202611080006_payment_review.sql` adds append-only
`payment_review_resolutions`, booking/user/media FKs, unique command digest,
request/before/after digests and bounded private context. It does not edit applied
migrations or existing money. Empty down/up is supported; existing domain/auth/activity data, stored outcomes and
unknown future tables block destructive down. Use forward repair with history.

400 rejects malformed input/evidence; 401/403 deny missing/stale/non-Owner
authority; 404 hides missing/non-case bookings. 409 covers stale case, incomplete
refunds, insufficient credit, unsafe stock and unresolved provider evidence; 422
means provider identity mismatch, 503 unavailable verification/business config.
No force release, generic status PATCH, unpaid override or automatic resolution.

```powershell
npm run check
npm run test:db --workspace be
npm run smoke --workspace be
```

The PostgreSQL/HTTP suite covers migration failure/down/replay/retention, late
money, verified refund completeness, cross-service idempotency, quantity-two
contention with checkout, damage/maintenance/inspection/policy gates, insufficient
credit, cancelled/past/amended/physical history, audit rollback, Owner/CSRF/private
evidence, provider GET outside locks, post-I/O role/financial changes, reopened
cases, full-history tokens and cursor pages. Positive provider responses are
controlled fixtures. No live settlement/bank refund/cancellation is claimed;
existing limitations remain in [reconciliation](PAYMENT_RECONCILIATION.md) and
[manual finance](MANUAL_FINANCE.md). Complete provider acceptance remains #47.
