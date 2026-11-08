# Payment persistence and internal balances (#38)

Follow-up #43 now adds [audited manual receipt/refund commands](MANUAL_FINANCE.md)
on this ledger; the historical storage-slice boundaries below do not grant public
or unauthenticated financial write access.

Follow-ups #39 and #40 now provide [sandbox initiation](MIDTRANS_SNAP.md) and
[verified notifications](MIDTRANS_NOTIFICATIONS.md). The boundaries below describe
this original storage slice; review/refund commands and reconciliation remain separate.

Migration `202611080001_payment_persistence.sql` implements storage for PRD
PAY-02/04/06 and AC-08, following the #18 receipt/refund baseline. It adds
`payments`, `payment_events`, `payment_refunds`, two aggregate views and one
internal read repository. It creates no endpoint, provider adapter, payment
verification, Admin command, deposit movement or reservation/allocation transition.

## Attempts and immutable receipt identity

Each payment belongs to one reservation, has `DP`, `FULL` or `FINAL` kind, positive
BIGINT integer-rupiah amount, IDR currency and MIDTRANS or MANUAL source. Its
command scope plus SHA-256 key digest is unique; request digest is immutable.
Future command handlers compare request/reservation identity on replay rather
than converting a uniqueness error into a fresh charge. DP/FULL initial and FINAL
commands have distinct scopes/order IDs. Amount, kind, parent, command identity,
creation/expected-expiry, expected merchant and original manual reference are
immutable. There is no delete or overwrite-receipt path.

MIDTRANS order IDs are unique, at most 50 ASCII letters/digits or `-_.~`, matching
the [official transaction details contract](https://docs.midtrans.com/reference/transaction-details-object).
Provider transaction IDs are independently unique and bounded to 256 characters;
they can attach once and cannot subsequently move to another attempt. Method can
attach once when the provider identifies it. Merchant identity is persisted before
initiation for later verification; actual merchant/order/amount/fraud/signature
comparison remains #40. No client input can authenticate provider evidence here.

Manual storage requires actor, method, actual receipt time and bounded reference.
This accommodates a private evidence reference; evidence access/content and
command authorization remain #43. Actual receipt time may predate data entry and
retains microseconds. Expected expiry is optional at this storage layer, finite
and after creation when present; #39/#42 must choose the approved deadline before
persisting the attempt. This does not approve a payment-method expiry policy.

New attempts start PENDING. PAID and PAID_NEEDS_REVIEW require actual receipt time,
verification time/reference, and provider transaction ID for MIDTRANS. These
requirements are storage consistency checks, **not proof that a signature or
receipt was verified**. Only future trusted backend commands may supply them.
Verified receipt metadata cannot be cleared/replaced and verified states cannot
regress to pending/failed/cancelled/expired. A failed/expired/cancelled attempt can
later record actual funds only as PAID_NEEDS_REVIEW. Explicit trusted reclassification
between paid/review states preserves receipt identity; authorization, audit and
safe inventory resolution still belong to #40/#44, not a generic status API.

## Bounded events and refund ledger

Payment events are append-only, unique by payment plus normalized event digest.
Fields are typed/allowlisted source, outcome, reason code, provider state, numeric
status code, fraud state, optional actor and finite timestamp. There is no raw
payload/JSON dump, token, signature, card data, customer contact or arbitrary
message column. Unsupported provider state should be recorded as a normalized
rejection reason without persisting raw input. A VERIFIED event alone never
credits an unverified attempt. Event digest normalization, transport retry history,
actual verification and transactional audits are responsibilities of #39/#40/#43.
The [official status API](https://docs.midtrans.com/reference/get-transaction-status)
is the provider integration reference; no status request is issued by this slice.

Refunds are separate positive-amount rows tied to the original received payment,
with unique command key/request digest, requester/approver, reason, source,
reference/method or provider refund ID, and actual/verified times. Pending, failed
and cancelled requests do not reduce receipts. Only VERIFIED rows do. Provider
refund IDs are unique and cannot be replaced; verified amounts/evidence/status
cannot be rewritten or deleted. Requested/approved actor IDs can be the same:
this schema invents no dual-control policy or role grant.

Only a verified receipt can have a refund request; amount cannot exceed that
receipt. A provider refund must refer to a MIDTRANS receipt. Manual refunds require
method/reference; verified provider refunds require provider refund ID. Refund
verification is an explicit future command, not an automatic consequence of
reservation cancellation or a payment status string. Provider refund initiation
and authoritative completion handling remain #43; see the
[official refund reference](https://docs.midtrans.com/reference/refund-transaction).

Pending storage rows do not reserve refund budget. Before any external/manual
disbursement, #43 must serialize initiation, account for unresolved refund
attempts and reconcile ambiguous results; the verified-ledger cap alone is not
permission to send multiple overlapping refund requests to a provider.

## Locking and aggregate semantics

Money writers use READ COMMITTED, lock Reservation first, then Payment (UUID order
if multiple), then refund rows; acquire idempotency locks in the established
command order. Any command that may touch inventory must enter the existing
Product-first allocation boundary **before** these locks. Never acquire Product
after money locks and never make provider calls while holding them.

Guards lock the same parent/payment and recheck the sum of verified refunds.
Concurrent verifications cannot exceed the original receipt. Privileged unordered
direct SQL updates may deadlock because PostgreSQL locks an updated row before its
BEFORE trigger; such transactions abort and must follow the documented writer
order. Triggers do not replace authorization, proof verification, idempotent replay
or same-transaction financial audit in the owning command services.

`payment_totals` retains the original paid/review status and amount, while deriving
`refund_state` as NONE/PARTIALLY_REFUNDED/REFUNDED from the separate ledger. A full
refund never rewrites the original receipt as a smaller amount. The PRD refund
lifecycle is represented by this derived state rather than destructive edits.

`reservation_payment_totals` derives independently of reservation status:

```text
gross_verified_received = verified PAID and PAID_NEEDS_REVIEW original amounts
verified_refunds = all verified refunds
net_paid = PAID amounts minus their verified refunds
unresolved_received_funds = PAID_NEEDS_REVIEW amounts minus their verified refunds
gross_verified_received - verified_refunds = net_paid + unresolved_received_funds
outstanding = max(original rental total - net_paid, 0)
overpaid = max(net_paid - original rental total, 0)
aggregate_payment_state = UNPAID / PARTIALLY_PAID / PAID / OVERPAID
```

Pending/failed attempts contribute no receipts. Review funds are visible as real
received money but do not silently satisfy rental credit or confirm a booking,
per #18. Explicit reclassification moves net funds between categories without
adding another receipt. Review-attempt counts are not reconciliation-case status;
a fully refunded review receipt can have zero remaining funds while retaining
its historical classification until the future resolution workflow records it.
Deposits, expected deposit, damage and provider fees never enter rental receipts.

Individual movements remain signed-BIGINT bounded. SQL SUM uses exact NUMERIC so
multiple large receipts cannot overflow or lose money. The **internal** read
repository serializes aggregates as canonical decimal strings, which may exceed
the per-movement bound. Counts are also internal text. No public JSON contract is
changed or widened; future API DTOs must explicitly review those aggregate bounds.
There is no artificial cash cap or conversion through JavaScript Number.

## Rollout, privacy and verification

The additive migration preserves existing agreements, allocations and sessions.
There are no payment seeds, approved prices, credentials or provider calls. Down
requires untouched financial/auth/reservation state and refuses unknown future
tables; it never uses CASCADE. After real use, use forward repair. Apply through
the existing reviewed migration workflow; production runtime still performs no
DDL. Runtime role grants for new tables/views remain the migration operator's job.

`readPaymentSummary` is internal data access. Callers own authorization and locking;
it is not a public lookup capability. Existing booking API `financials.available`
remains false, and the #36 page continues to show unavailable live balances until
verified payment services and their DTO integration are implemented. Checkout
remains gated; no storage row can resurrect an expired/released booking.

Nine real PostgreSQL cases cover atomic migration failure/down/replay and future
guard; unique attempts/transactions/keys; immutable exact money; bounded append-only
events; DP/final/overpayment; partial/full refunds and unchanged receipts; explicit
review funds/reclassification without inventory resurrection; required approvals/
proof/refund references; concurrent refund cap after a lock wait; manual historical
timestamps and aggregate precision beyond BIGINT. SQL fixtures simulate verified
facts only inside unique disposable databases and are not provider or role tests.
The #33 migration test is pinned to its own migration so later schema additions
do not change what it rolls back.

Run `npm run check`, `npm run test:db --workspace be` with an isolated PostgreSQL
test-admin URL, and `npm run smoke --workspace be`. #39–#44/#47 still own actual
provider, callback, permission and reconciliation/failure recovery evidence.
