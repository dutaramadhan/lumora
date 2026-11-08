# Verified Midtrans notifications (#40)

Follow-up #42 now adds [final receipt eligibility](FINAL_PAYMENTS.md) to the same
verifier, without reservation or inventory mutation. The original initial-payment
boundaries below remain the context for this slice.

Follow-up #41 now adds the [durable worker](https://github.com/dutaramadhan/lumora/blob/main/docs/development/PAYMENT_RECONCILIATION.md).
References below describe this original notification slice; review resolution,
final-payment commands and production approvals remain separate.

Express owns `POST /api/webhooks/midtrans`, mounted when backend sandbox
credentials are configured. It uses the #38 ledger and #29 allocator; there is no
new schema, Next.js payment backend, browser confirmation authority or production
provider mode. Public checkout remains gated by approved scheduling (#12), the
reconciliation worker/release authority (#41) and frontend integration (#45).

## Transport and authenticity

Send JSON (maximum 16 KiB), without compression. No Admin cookie, customer session,
Origin or CSRF token grants payment authority. Successful processing, normalized
duplicates and authenticated unknown orders return `200 {"received":true}` with
`Cache-Control: no-store`. Responses contain no booking/payment IDs, balances,
signatures, tokens or provider diagnostics.

Validate bounded fields and compare SHA-512 of exact
`order_id + status_code + gross_amount + server_key` using constant-time digest
comparison. Signature validation precedes provider requests and database writes.
The signature does not authenticate every field: **also always fetch the current
Status API response** using the fixed HTTPS sandbox host, Basic auth, five-second
timeout, redirect rejection and 16 KiB response limit. No network retry runs under
a database lock.

Compare configured/persisted merchant, order, exact integer-rupiah amount, IDR
currency when supplied and transaction identity. An already attached transaction
or method cannot change, nor can a transaction attach to a second attempt. Fetched
truth takes precedence over notification state/fraud; an old notification can
legitimately fetch newer status. Unsupported states, bad dates/fraud/currency and
unavailable proof fail closed. A 404 never authorizes inventory release.

Malformed input returns 400, bad signature 401, known identity/amount mismatch 422,
provider verification unavailability 503 and a failed local transaction 500.
Retryable failures acknowledge no financial change. Known mismatches record
bounded normalized rejection events. Malformed/unauthenticated requests and
unavailable upstream evidence cannot manufacture payment history.

## Transactional effects

After network work, enter shared READ COMMITTED Product locking. Lock Reservation,
physical/allocation rows in stable order, then Payment. Recheck identities and
deduplicate a normalized authoritative-state SHA-256 digest under these locks.
Receipt, allocation, append-only event and redacted audit commit together. A failed
audit rolls back the dedup marker, so delivery retry can succeed.

| Authoritative evidence                                     | Effect                                                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pending` / `authorize`                                    | Observation only; never money or confirmation                                                  |
| `capture`, code 200, `credit_card`, fraud `accept`         | Successful receipt, subject to safety checks                                                   |
| `settlement`, code 200, acceptable fraud                   | Successful receipt; cards require explicit fraud `accept`; non-card missing fraud is permitted |
| `deny` / `failure` on PENDING                              | FAILED payment                                                                                 |
| `expire` on PENDING                                        | EXPIRED payment                                                                                |
| `cancel` on PENDING                                        | CANCELLED payment                                                                              |
| Pending/old status after a terminal payment                | Never regress or replace receipt evidence                                                      |
| Success after FAILED/EXPIRED/CANCELLED or unsafe inventory | PAID_NEEDS_REVIEW, never resurrect allocation                                                  |
| Reversal/refund/adverse fraud after PAID                   | PAID_NEEDS_REVIEW with original receipt retained; no inferred refund or stock release          |

`confirmHeld` reuses the allocator's eligibility query for active GOOD units,
maintenance, overlaps, return/inspection and explicit scheduling policy. It only
promotes the **same complete set** of never-handed-over HELD units to RESERVED
and the reservation to CONFIRMED; it never selects replacements. The original
30-minute hold must still be live at the final update after any lock wait.
Missing policy, including normal bootstrap, permits recording funds only as review.

Only a DP/FULL initial attempt matching the immutable agreement's initial payment,
with no other verified receipts, can confirm here. FINAL validation belongs to #42.
Receipt times use Midtrans's `settlement_time` or capture `transaction_time`,
strictly interpreted in Asia/Jakarta and stored as UTC. Later settlement cannot
overwrite earlier captured receipt evidence. Duplicates cannot count money twice;
review never automatically reclassifies as paid.

**OPEN DECISION:** paid-time/grace exceptions remain #12; an earlier provider
timestamp cannot extend an elapsed hold here. Failed payments do not immediately
cancel a booking or release stock: #41 reconciles other attempts, receipts and
Snap capability first. Refund commands/ledger handling remain #43, review resolution
#44. A reversal/refund signal quarantines rental credit and records event/audit;
it is not completed reconciliation. Reservation status stays independent of
payment review. Later operations must honor financial/handoff gates rather than
assuming CONFIRMED means fully paid.

## Setup and evidence

Keep sandbox credentials backend-only in ignored `.env`, as in
[MIDTRANS_SNAP.md](MIDTRANS_SNAP.md). Configure the dashboard's Payment Notification
URL as `https://<approved-test-origin>/api/webhooks/midtrans` only when reachable
and approved for sandbox testing. Finish redirect is different and cannot establish
payment truth. Localhost cannot receive provider delivery. This issue does not
publish a tunnel, change dashboard settings or enable public checkout.

```powershell
npm run check
npm run test:db --workspace be
npm run smoke --workspace be
# Explicit network probe; requires sandbox credentials + isolated test admin DB:
npm run test:sandbox:notifications --workspace be
```

Sixteen real PostgreSQL/HTTP cases cover DP/FULL success, eligible/challenged
capture, unlocked provider I/O, forged/malformed input, amount/identity mismatch,
404/unavailable/oversized responses, concurrent duplicates and out-of-order status,
four failure mappings, elapsed and released/reassigned holds, concurrent
cancellation/manual funds, unit/maintenance/overlap/physical hazards, audit
rollback/retry, reversal/refund review, absent scheduling and transaction reuse.
Three unit cases cover exact signatures/money, strict Jakarta calendar timestamps
and normalized history. Settlement/capture responses are controlled fixtures.

On 8 November 2026 the explicit probe created a real sandbox Snap session,
rejected a forged local delivery before provider access and proved that a manually
delivered signed success envelope with authoritative not-found status could not
credit money or confirm a booking. It uses a unique disposable database and emits
redacted metadata only; no bank selection or funds transfer occurs. This is not
proof of inbound public HTTPS delivery or settlement. An exploratory sandbox
Core-VA request returned HTTP 403; that flow is not application checkout. Actual
settlement was subsequently verified through trusted reconciliation in
[acceptance #47](PAYMENT_ACCEPTANCE.md). Public inbound delivery still needs a
reachable test origin before deployment (#67). These tests do not establish production readiness.

Official references checked during implementation:

- [Notifications, authenticity and retries](https://docs.midtrans.com/docs/https-notification-webhooks)
- [Authoritative status](https://docs.midtrans.com/reference/get-transaction-status)
- [Status lifecycle and reversals](https://docs.midtrans.com/docs/transaction-status-cycle)
- [Sandbox test boundaries](https://docs.midtrans.com/docs/testing-payment-on-sandbox)
