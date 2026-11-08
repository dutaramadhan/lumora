# Audited manual receipts and verified refunds (#43)

Implements FR-07, PAY-06, BR-11 and AC-08. These Express commands record actual
rental money and explicit refund actions. They calculate no cancellation penalty,
refund entitlement or deposit settlement, and send no provider refund/transfer
request. Published policy remains #12; review resolution is documented in [PAYMENT_REVIEW.md](PAYMENT_REVIEW.md); UI remains #46.

## API and authority

All routes require the existing Admin cookie, JSON, matching Origin/Referer,
`X-CSRF-Token` and UUID `Idempotency-Key`. Responses use the common envelope and
`Cache-Control: private, no-store`. Recheck active user/session/role/CSRF after
Product locking and again after provider I/O. Booking/customer cookies grant no
authority here. Admin/Owner may record receipts; refund commands are Owner-only
under the existing default finance permission boundary. No implicit Admin finance
grant or mandatory two-person policy is introduced: an Owner may authorize and
verify their own request, with both identities retained.

| Route                                                          | Input / effect                                                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/admin/reservations/:id/manual-payments`             | `{kind,amount,method,received_at,reference?,evidence_id?,reason,confirmed_received:true}` records actual receipt                   |
| `POST /api/admin/payments/:paymentId/refunds`                  | `{source,amount,reason,approved:true,reference,evidence_id?,method?,provider_refund_id?}` creates authorized PENDING refund        |
| `POST /api/admin/payments/:paymentId/refunds/:refundId/verify` | Manual: `{confirmed_refunded:true,refunded_at,reference?,evidence_id?}`; provider: `{}`. Only verified completion reduces receipts |
| `POST /api/admin/payments/:paymentId/refunds/:refundId/cancel` | Manual pending only: `{confirmed_not_disbursed:true,reason}` releases budget, not money                                            |

Money is a positive canonical BIGINT rupiah string, never a float. Times are
explicit UTC instants, valid Gregorian dates, at most microsecond precision and
not in the future. Methods/references/reasons are bounded nonempty single-line
text (40/200/500 characters). Receipts allow DP/FULL/FINAL; deposits are separate.
At least one reference or evidence UUID is required for receipt/manual proof.
Evidence must be a current unarchived EVIDENCE object from the existing private
media module; product images and unknown/archived media cannot authorize new
money. A reference is retained when supplied; evidence-only references receive a
stable `evidence:<UUID>` identity. No raw images or contact details enter events.

Manual refund requests include their declared method and request/correlation
reference before disbursement. Verification supplies the actual transfer time and
confirmation reference/evidence. The request reference is not itself proof of
completion. Provider requests instead supply the provider refund ID as a canonical
positive decimal string and the merchant refund key as `reference`; method comes
from verified provider evidence, not client input. Supported provider refund
methods follow the documented card/wallet/QRIS/credit allowlist; a VA receipt can
still be refunded manually with actual manual evidence.

## Receipt integrity and inventory

Product → fresh actor/session → Reservation → units → Payments serialization
ensures booking, payment and refund writers see current committed balances.
Record the receipt and actual time/method/reference/evidence, server actor and
verification time, immutable reason, normalized event and redacted audit atomically.
Keys are digest-only; same normalized request replays its original record with
HTTP 200 rather than adding money (HTTP 201 on first creation). Changed payload
under that key returns `IDEMPOTENCY_KEY_REUSED`. The same method/reference or
evidence cannot be entered again for that reservation under a different key.

Actual receipts on active confirmed/operational bookings credit rental money;
overpayment remains visible in the exact aggregate. Cancellation/expiry or existing
review funds cause PAID_NEEDS_REVIEW. Initial awaiting-payment receipts can confirm
only when current credit plus this amount reaches the immutable agreement's
initial requirement, no uncertain gateway capability remains, and the shared
allocator confirms the complete original safe/live HELD set. Missing scheduling,
insufficient initial funds or unsafe units records review money without an unpaid
override, replacement allocation or hold extension. Refunds never change units or
reservation status. A failed audit rolls back receipt/confirmation together.

## Refund budget and completion

Requests require a verified compatible original receipt, positive amount, explicit
Owner approval/reason and unique command/provider identity. PENDING plus VERIFIED
amounts reserve at most the original received amount under the same parent locks;
pending requests do not reduce net receipts. The cap includes both manual/provider
refunds. A provider ID is namespaced by merchant, globally unique and bound to its
original payment and merchant refund key. Cross-payment/changed-key replay is denied.

Manual verification is the authorized Owner's explicit attestation of an actual
completed transfer with actual time/reference/evidence. Duplicate proof reference
and method or evidence cannot count twice against the same original receipt.
Provider verification performs only an authenticated, bounded, fixed-host Status
GET outside locks. Match original merchant/order/transaction/amount/currency/fraud,
then exactly one refund ID/key/amount entry with supported confirmation method and
valid `bank_confirmed_at`. A cumulative `refund_amount`, request acknowledgement,
bare `refund` status, absent/duplicate entry or unconfirmed bank field is not enough.
Unsafe large numeric IDs are rejected rather than rounded by JavaScript.

After network work, reauthorize and lock again before the immutable VERIFIED row,
actual completion timestamp, verifier identity/evidence, normalized event, command
key and audit commit. Only then do existing net/outstanding/refund views change.
Provider outages/mismatch/unconfirmed responses keep PENDING and create bounded
unresolved evidence/audit; the Owner may retry the same verification. Already
verified provider records replay without another GET. No provider body, card data,
signature, API key or arbitrary provider message is stored or logged.

Only an undispatched manual pending request may be cancelled locally with explicit
non-disbursement attestation. Verified refunds are immutable. Provider pending
liability cannot be freed by local cancellation or a 404; reconciliation remains
#44. Cancelling a reservation never creates a refund or rewrites receipt history.
Existing webhook risk review remains independent: review funds are not silently
reclassified as rental credit by this command, even after a verified refund.

## Persistence, errors and verification

Migration `202611080005_manual_finance.sql` adds nullable immutable receipt/refund
evidence/reason/verifier fields and digest-only `financial_command_keys` for verify/
cancel identity and cancellation reasons. Existing historical rows remain valid;
new command handlers enforce complete actor/proof fields. Media originals and
financial records remain retained. Down refuses populated or future history.

400 rejects malformed/future/unsupported proof; 401/403 deny stale sessions,
CSRF or role; 404 hides missing parent/mismatched refund scope. 409 covers closed,
duplicate, over-budget or unconfirmed refunds and immutable verified proof. 422
rejects provider identity/amount mismatch; 503 means provider proof is unavailable.
Database/audit failure returns no financial success; retry uses the original key.
There is no destructive adjustment/PATCH or automatic provider-disbursement endpoint.

```powershell
npm run check
npm run test:db --workspace be
npm run smoke --workspace be
# Explicit read-only sandbox negative probe; private keys + isolated test admin DB:
npm run test:sandbox:refund-verification --workspace be
```

Fifteen PostgreSQL/HTTP cases cover atomic migration/down/replay, exact large manual
money, actor/reference/key replay, validated private evidence, safe original-unit
confirmation and review gates, Owner/CSRF/role controls, partial/full refunds,
concurrent reserved budget and proof uniqueness, duplicate verification across
services, manual cancellation, booking cancellation independence, unlocked provider
verification, unconfirmed/unavailable/mismatched proof, post-I/O role changes and
audit rollback. Two unit cases cover strict input normalization and bank-confirmed
provider identity/amount/precision checks. Successful bank responses are fixtures.

On 8 November 2026 the explicit probe performed a real sandbox Status GET for a
synthetic original receipt/order in a disposable DB. Not-found evidence kept the
refund PENDING with zero deduction. It sent no provider POST/refund/transfer and
does not prove a live bank-confirmed refund or original settlement. Subsequent
[acceptance #47](PAYMENT_ACCEPTANCE.md) proves real BCA DP/final/full settlement;
live bank-confirmed refund verification remains a provider/deployment check (#67).
No production-readiness claim or merchant-dashboard configuration change follows.

Official references: [specific refund/bank confirmation fields](https://docs.midtrans.com/reference/get-transaction-status),
[request versus bank confirmation](https://docs.midtrans.com/reference/refund-transaction).
