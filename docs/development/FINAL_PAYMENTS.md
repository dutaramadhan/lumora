# Scoped final-balance attempts (#42)

Implements PRD BR-10, PAY-06 and AC-08. Express owns
`POST /api/payments/:reservationId/final`; the request is `{}` with a fresh UUID
`Idempotency-Key`. No caller amount, currency, deadline, method, order ID or status
is accepted. The browser cannot establish payment truth.

## Authorization and activation

Use either the existing Admin/Owner session or a verified booking session scoped
to this reservation, plus same-origin/Referer and matching `X-CSRF-Token`. If an
Admin cookie is present it takes precedence; an invalid Admin cookie does not fall
back to another identity. Anonymous/expired/revoked/inactive credentials fail 401,
CSRF/Origin fails 403, another customer's reservation fails generic 404. Current
DB session, CSRF, scope and active role are rechecked after Product serialization
and again before dispatch/session exposure. Middleware alone is insufficient.

Normal bootstrap mounts the route but supplies **no approved final schedule**.
Authenticated commands return `503 FINAL_PAYMENT_NOT_READY`; credentials alone do
not enable it. Owner-approved balance deadline, permitted lifecycle window and
method-expiry policy remain #12. The current engine requires CONFIRMED, a positive
verified initial credit and no review funds; it does not invent post-handoff or
cancelled-booking collection policy. A production policy adapter still needs review.

Isolated non-production tests explicitly inject `FinalScheduleFixture` with
`purpose:SYNTHETIC`, a canonical UTC deadline and a 6–30 minute attempt window.
Copy this fixture once, cap each attempt at the absolute deadline and whole
minutes, and reject less than six remaining minutes (including the provider's
five-minute minimum/request budget). These values are engineering fixtures,
**not approved business defaults**. Production rejects synthetic scheduling.

## Ledger, command and provider sequence

Under Product-first locking, revalidate authority and reservation, lock current
payments, and compute exact integer-rupiah outstanding from original rental total
minus PAID credit plus verified refunds. Review money is not rental credit;
expected/actual deposits never enter this amount. Pending refunds, uncertain
provider capabilities, other pending receipts and unresolved review block a new
charge. A fully paid/overpaid booking returns `409 NO_BALANCE_DUE`.

Store a new FINAL payment with `FINAL_RENTAL_PAYMENT` command scope, digest-only
UUID key/request identity and a unique `LMR-FINAL-<UUID>` order distinct from DP.
Insert its initiation, immutable ledger basis/absolute deadline, event and redacted
actor audit in the same transaction. The basis includes all other payment identities,
statuses/amounts and refund identities/statuses/amounts, so equal net balance after
different movements still invalidates an old command. No raw key, PII, token or
provider payload enters audit/history.

After commit, reuse the sandbox Snap adapter and once-only dispatch protocol.
FINAL expiry starts at this payment's creation time, not the old rental hold.
The provider request runs outside locks. Recheck current authorization, amount,
ledger basis, status and deadline before dispatch and before exposing a session.
Successful responses use the existing envelope with
`{integration_status:READY,payment_id,order_id,status:PENDING,snap_token,redirect_url}`,
201 for creation and 200 for a current same-key replay; all are private/no-store.

Same-key replay never resends the provider POST or rewrites the original amount.
Different-key duplicates return `PAYMENT_RECONCILIATION_REQUIRED`. Cross-reservation
key reuse returns `IDEMPOTENCY_KEY_REUSED` after access checks. Closed attempts
return `PAYMENT_ATTEMPT_CLOSED`; changed ledger/deadline returns
`PAYMENT_BALANCE_CHANGED`. A changed/paid-in-full state cannot expose stale tokens.

Definite first-send rejection/non-send marks **only this final attempt** failed
and compensated. It never cancels the confirmed booking, releases units or alters
the earlier DP. A new key can retry after that proven non-creation. Unknown results,
failed final audit or concurrent balance/auth changes retain private recovery data
and withhold capability; retries cannot create replacement charges. A previously
exposed session cannot be taken back from a browser: subsequent paid evidence
against an obsolete basis is recorded as review, not silently credited.

## Verified receipt and recovery boundaries

The existing #40 verifier handles final receipts using the same merchant/order/
amount/transaction/fraud checks and fresh ledger-basis eligibility. A current exact
receipt becomes PAID and the live aggregate balance recomputes automatically.
Neither reservation status/version nor unit allocations change. Duplicate or
out-of-order provider evidence cannot double-count money. Expired, cancelled,
obsolete-basis or otherwise unsafe final money becomes PAID_NEEDS_REVIEW.
After a verified refund of previously settled credit, a new command recomputes the
new outstanding and uses another order; it never reuses the old paid order.

The #41 automatic worker remains **initial-hold reconciliation**, not an automatic
FINAL cancellation/replacement scheduler. Unknown, expired or provider-terminal
final attempts with uncertain Snap capabilities keep blocking new charges until
authorized reconciliation/review (#44) proves closure. A status string or 404 alone
does not authorize replacement. The diagnostic initiation state/events remain
durable and visible; there is no public force-retry/reset or implemented Admin
review screen here. This conservative boundary avoids guessing final-payment
outage/cancellation policy. Initial hold release behavior is unchanged.

## Persistence and verification

Migration `202611080004_final_payments.sql` adds nullable immutable final metadata
to existing initiations and extends their insert guard for FINAL. Existing initial
rows/data remain unchanged. Internal SQL helpers derive ledger basis/eligibility;
they grant no HTTP access. Down refuses populated or future history and restores
the initial-only guard; production runtime performs no DDL.

```powershell
npm run check
npm run test:db --workspace be
npm run smoke --workspace be
# Explicit sandbox token probe, using private credentials + isolated test DB:
npm run test:sandbox:final --workspace be
```

Nineteen PostgreSQL/HTTP cases cover migration atomicity/down/replay, exact net
amount with manual receipts/refunds, customer scope/Admin roles/CSRF, fresh session
revocation, cross-instance duplicate keys, unlocked provider I/O, balance changes,
equal-net obsolete basis, verified receipt/refund recomputation, duplicate delivery,
provider timeout/malformed/rejection, missing/production schedule gates, pending
refunds/status restrictions, audit rollback and private recovery capability.
One adapter unit case covers a distinct final-attempt expiry and exact large money.

On 8 November 2026 the explicit probe created a real sandbox FINAL Snap token for
synthetic IDR 10,000 outstanding and proved same-key replay used one POST. Its DP
receipt was a controlled synthetic fact in a unique disposable database. It did
not select a bank, transfer funds or prove real DP/final settlement/public webhook
delivery. The earlier sandbox cancellation HTTP 401 limitation remains documented
in the reconciliation guide; no live cancellation or production-readiness claim
is made. The subsequent [customer UI #45](CUSTOMER_PAYMENTS.md) and
[acceptance #47](PAYMENT_ACCEPTANCE.md) cover the protected UI and real BCA
DP/final settlement; public webhook delivery and live cancellation remain unproven.

Provider references checked: [Snap request](https://docs.midtrans.com/reference/create-checkout-token-api),
[absolute expiry and replay](https://docs.midtrans.com/docs/snap-advanced-feature).
