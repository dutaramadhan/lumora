# Admin payment ledger and review workspace (#46)

`/admin/payments` implements PRD FR-07, PAY-05/06 and DESIGN §6.7 using #43's
audited receipt/refund and #44's review commands. It adds no transfer, cancellation,
policy, Next business endpoint or database migration. Utilities stay in TSX with
shared native controls and focused command/evidence components; no styles.ts.

## Roles and read APIs

Admin/Owner can read operational payment records and record actual rental receipts.
Only Owner can request/verify/cancel refunds or read/resolve review cases. This
does not grant reports, pricing/settings, user access or an unpaid override.
Middleware and fresh repository user/session/CSRF/active-role checks are authoritative.

| Endpoint                                | Contract                                                                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/payments`               | Newest-first 25 rows; optional exact source MANUAL/MIDTRANS, status PENDING/PAID/FAILED/EXPIRED/CANCELLED/PAID_NEEDS_REVIEW, `booking_code` and `after`. `{items,next_cursor}`.                             |
| `GET /api/admin/payments/:id`           | Original payment, reservation and exact balance; independent `{refunds:{items,next_cursor},events:{items,next_cursor}}`. Optional `refunds_after`/`events_after`; 25 refunds/50 normalized events per page. |
| `GET /api/admin/payment-bookings/:code` | Exact-code reservation/balance lookup, including bookings with no payment attempt. It grants no guest code-only access.                                                                                     |

Rows expose local IDs, source/kind/status, IDR amount, necessary method/reference
or provider order ID, actor/reason, private evidence identity and UTC timestamps.
Refunds distinguish planned references from actual verified completion evidence
and retain requester/approver/verifier. Events expose normalized outcomes/reasons/
provider state/code/fraud/actor/time only. No Snap capability, signature, key digest,
provider transaction ID/raw response, customer contacts or arbitrary notes are sent.

Reads use one repeatable-read snapshot, preserving consistent booking/ledger
values. Timestamp/ID cursors retain microseconds and are bound to selected filters
or the specific payment/history kind. Malformed/borrowed/changed-filter cursors
return 400; unknown parameters, arrays and oversized input are rejected. Cursors
are hints, never authority. Records missing return generic 404, stale sessions
401; all responses are private/no-store. No new DDL or financial writer is added.

## Display and operations

Static HTML/RSC contains no private records. The authenticated client mounts inside
the existing Admin privacy shield. Loading, empty, read failure and retry remain
distinct; failed reads never fabricate zero money. Superseded reads abort and
cannot restore stale data. Filters apply server-side and reset page history.

Detail separates original attempt from exact net rental credit/refunds/outstanding/
review/overpaid. Money remains decimal strings/BigInt formatting, not Number or
browser tariffs. Dates show inclusive usage; timestamps are WIB. An elapsed expiry
does not establish payment failure or safe stock release. Deposits remain separate.

**Cari saldo booking** supports manual receipts even without an existing attempt.
Receipt fields are DP/FULL/FINAL, actual amount/method/time, reason, reference or
private evidence and explicit received attestation. WIB input converts to UTC
independently of the browser timezone; backend validation and allocator own truth.

Owner records a PENDING refund plan, then separately verifies actual completion.
Provider verification submits no client success proof; server requires #43's
authenticated bank-confirmed evidence. IDs/merchant refund keys refer to external
refunds already created; this form sends no transfer. Unsupported methods show
correctable guidance. Only undispatched manual plans can cancel locally; verified
refunds have no mutable action, and provider plans cannot be locally cancelled.

Evidence uses existing private EVIDENCE upload (JPEG/PNG/WebP, maximum 5 MiB).
Its uploaded ID stays in memory for the command. Authorized no-store Blob previews
are bounded and object URLs revoked on hide/unmount/replacement, protected by the
global privacy shield. No optimizer, public route or provider receives these files.

## Commands and uncertainty

A keyboard/focus-managed review dialog precedes each POST. Same-origin transport
adds current CSRF and UUID Idempotency-Key with no-store, redirect rejection and
timeout. Double clicks are fenced. Sending/uncertain forms retain immutable body/
key and lock list/filter/tab navigation. Explicit retry sends the same command;
**Periksa catatan tanpa mengulang** performs reads while preserving the form/key.

An initial known validation/state rejection can allow correction. After any unknown
outcome, later failure cannot disprove earlier acceptance and never generates a
replacement key. Draft/uncertain forms request native unload warning. No private
record, file, key or CSRF enters browser storage/URLs/logs. Leaving/reloading or
losing the authenticated context clears memory; reconcile existing records before
starting another command. Revalidation never automatically repeats a mutation.

Command acknowledgement and follow-up reads are separate: success shows the local
record ID, and refresh failure does not falsely claim rollback. New manual receipts
select their returned payment and reset history cursors. Role changes remount
private state; Owner actions/case queries disappear on downgrade.

## Review and limits

Owner cases retain OPEN/RESOLVED state, current token, period, independent money,
task, related payment IDs (bounded summary; full ledger via exact booking filter)
and last audited outcome. Warnings persist: review funds are not rental credit,
refund requires full verified coverage and rebooking always rechecks stock and
the original agreement. New evidence can reopen a case. A stale token keeps inputs
but requires explicit close/reload/review before a fresh decision. No client status
PATCH, forced allocation, entitlement calculation or new commercial policy exists.
#12 gates remain. Financial closure is not operational completion. See
[MANUAL_FINANCE.md](MANUAL_FINANCE.md) and [PAYMENT_REVIEW.md](PAYMENT_REVIEW.md).

The local customer sandbox has a disabled fixture actor and does not copy ordinary
Admin credentials. Use the normal authenticated environment or deliberately
provision a separate test operator with existing owner-recovery procedures for
manual Admin trials. This feature does not silently activate an account.

## Verification

Run `npm run check`, `npm run test:db --workspace be`, `npm run smoke --workspace be`
and `npm run smoke --workspace fe`. Coverage includes exact private reads, filter/
history cursor binding, no-payment lookup, revoked access, redaction, manual
same-key retry, evidence, refund lifecycle, unsupported-provider validation,
stale review, role downgrade, privacy and 375/390/430/768/1024/1440 widths.
Browser API responses are fixtures; PostgreSQL suites prove money, auth and
allocation behavior. ADMIN_PAYMENTS_SCREENSHOT optionally captures synthetic
mobile/desktop artifacts. No real transfer/refund is exercised here; full sandbox
acceptance remains #47.
