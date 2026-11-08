# Customer Snap redirect and scoped final payment (#45)

For an explicit isolated local trial, use [LOCAL_SANDBOX.md](LOCAL_SANDBOX.md).
This development-only fixture does not enable ordinary/production checkout.

Implements PRD FR-06, PAY-01/06 and AC-05/08 on the existing checkout and private
booking screens. Utilities remain directly in TSX, with small shared handoff and
booking-finance components. Express owns prices, ledger, payment verification,
session/CSRF authority and allocation; no Next business endpoint or migration is
introduced.

## Snap handoff and return

Checkout accepts both the original NOT_INTEGRATED receipt and the reviewed READY
session contract from #39. READY requires local payment UUID, PENDING state, valid
token and an HTTPS URL on exactly `app.sandbox.midtrans.com`, with the known Snap
v2/v3/v4 redirection/vtweb UUID path. Credentials, ports, query/fragment, arbitrary
schemes, lookalike hosts and production hosts are rejected. Only local ID and safe
URL enter the display model; raw token/order/provider data is not projected.

Snap Redirect uses a native, explicit link in a new tab with noopener, noreferrer
and no-referrer. No automatic redirect, popup SDK/client key or browser payment
verification is needed. Opening it does not mean payment succeeded. The customer
is told to save the booking code, return to status after payment/interruption and
verify code plus WhatsApp if the tab is lost. Expected manual deposit remains
separate from rental money.

Backend bootstrap sets `callbacks.finish` to its configured PUBLIC_ORIGIN plus
the fixed `/booking` route. The adapter accepts only this path, no query/hash or
credentials, HTTPS (or explicit HTTP loopback for development). Caller data cannot
choose a callback URL. Existing provider/method and scheduling gates remain. The
merchant dashboard finish/unfinish/error settings should point to this same
booking route for paths where provider dashboard preferences apply; this issue
does not change the merchant dashboard or expose local development over HTTPS.

Return query parameters, including order/status/success hints, are ignored and
removed from browser history. They grant no booking access and cannot mark paid.
A fresh landing/reload requires paired verification; an already verified mounted
booking view revalidates its scoped backend GET on focus/pageshow/visibility
return. Failed or cross-booking refresh keeps details hidden. Backend database
truth may remain pending while webhooks/reconciliation are delayed; customers
can explicitly refresh again. No provider request is made by the browser.

The initial receipt remains an immutable creation event. Current database time
is supplied separately as `X-Server-Time`; replay preserves the original receipt,
amounts and hold deadline. Countdown uses server time plus elapsed client time,
not a new 30-minute timer per render/retry. Expiry hides the initial payment link
and asks for verified status; it never releases inventory or declares payment
failure. Older responses without clock metadata fall back to the local clock for
display only. Booking reads likewise include `server_time` for their countdown.

## Scoped rental projection

Paired lookup and scoped GET add `rental_payments` alongside the legacy
`financials.available:false` placeholder. The placeholder remains for backwards
compatibility and unknown deposit lifecycle; consumers use the separate reviewed
rental projection for actual sewa money. A single SQL statement reads booking and
ledger aggregates from one snapshot, avoiding confirmed/old-money combinations.

Rental fields are currency IDR, net_paid, outstanding, verified_refunds,
unresolved_received_funds, overpaid, state UNPAID/PARTIALLY_PAID/PAID/OVERPAID,
pending_attempts and review_attempts. Amounts/counts are canonical decimal strings;
no float conversion. Positive per-attempt amounts stay BIGINT strings; aggregates
are decoded with bounded decimal precision without truncating to a JavaScript
Number. The newest ten attempts include only local ID, DP/FULL/FINAL kind, status,
amount and UTC expiry. Aggregate counts cover the entire ledger, not just ten rows.
No contacts, evidence, references, provider identifiers, capabilities or Admin
events are returned. Original agreement values remain clearly historical.

The UI shows current rental state separately from reservation lifecycle, exact
net/refund/outstanding/review/overpaid values and normalized attempt outcomes.
Review funds are visibly excluded from rental credit; customers are told not to
pay again or create another booking. A confirmed reservation does not imply full
payment. Deposit received/used/refunded remains unavailable, never fabricated zero.
Legacy booking responses without the additive projection still show unavailable
finances. The existing privacy shield, 15-minute access and logout remain intact.

## Final payment and safe retry

For a currently CONFIRMED booking with outstanding money, no review and no
unrelated pending attempt, the customer can explicitly prepare final payment.
This is a presentation affordance, not eligibility authority. The backend #42
command receives only `{}`, scoped HttpOnly cookie, CSRF and a UUID idempotency
key, with same-origin/no-store, no redirects and a bounded timeout. It recomputes
the amount/basis and enforces policy. FINAL_PAYMENT_NOT_READY shows an accurate
unavailable state; #12 still gates real scheduling. No browser-supplied amount,
status, method or policy is sent.

One in-memory key is retained for the mounted verified scope after an uncertain
POST. Explicit retry uses that exact key/body; double clicks are fenced and no
POST retries automatically on focus, polling or network restoration. READY exposes
only the validated handoff URL and does not change booking/payment status. Hiding
the page clears that URL and invalidates late responses while retaining minimal
retry identity; revalidation must precede another explicit same-key request. A
changed ledger/closed attempt/reconciliation requirement returns safe recovery
guidance, never a replacement key. Closing access and paired verification again
starts a fresh UI context; the backend still blocks unsafe replacement charges.

No form, key, session, balance or payment URL enters local/session storage or logs.
Reload/tab close deliberately loses in-memory request identity, so recovery starts
with the original booking lookup, not a new checkout. Callback success never
overrides current server pending/failed/expired/cancelled/review states.

## Checks and limits

```powershell
npm run check
npm run test:db --workspace be
npm run smoke --workspace be
# Install Chromium as documented in README, or on Windows use installed Edge:
$env:PLAYWRIGHT_CHANNEL='msedge'
npm run smoke --workspace fe
```

Unit/HTTP/browser coverage includes safe URL projection, exact money, scoped CSRF,
same-key retries, malformed success, forged return parameters, new-tab handoff,
server-clock hold display, backend refresh after return, late-response privacy,
pending/failed/expired/review states, unavailable policy, refund totals, cross-scope
denial and 375/390/430/768/1024/1440 widths. PAYMENTS_SCREENSHOT optionally writes
synthetic desktop/mobile browser artifacts. Browser API responses are fixtures;
PostgreSQL tests separately prove scoped ledger truth and protection. No live
money transfer, webhook delivery or complete sandbox settlement is claimed.
Full real-provider acceptance remains #47; cancellation access limits remain in
[reconciliation](PAYMENT_RECONCILIATION.md). Production launch still needs #12.

Official provider behavior: [Snap redirect and finish callbacks](https://docs.midtrans.com/docs/snap-advanced-feature),
[server-side payment verification](https://docs.midtrans.com/docs/https-notification-webhooks).
