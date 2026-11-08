# Sandbox Snap initiation (#39)

Follow-up #42 also reuses this dispatch protocol for [final balances](FINAL_PAYMENTS.md),
with separate attempt/deadline/ledger checks and no rental-hold compensation.

Follow-up #40 now implements [verified notifications](MIDTRANS_NOTIFICATIONS.md).
References below to #40 describe the boundary of this original initiation slice;
the scheduler, frontend and production scheduling gates still remain separate.

Express can orchestrate an initial DP/FULL Snap session around the #32 hold engine
and #38 payment ledger. This slice does not implement verified notifications (#40),
the pending-payment scheduler/release authority (#41), final payment (#42), Snap
UI (#45) or production scheduling approval (#12). It never marks money paid or
confirms a reservation from token creation or a browser callback.

## Configuration and activation boundary

Backend-only `MIDTRANS_SERVER_KEY` and matching `MIDTRANS_MERCHANT_ID` configure
the adapter; `MIDTRANS_ENVIRONMENT` must be `sandbox`. Missing credentials leave
the adapter absent; partial, live-key or unsafe configuration fails startup with
field names only. Secrets are never printed or stored in payment rows. The
adapter's HTTPS Snap/Core hosts are fixed sandbox hosts, not environment URLs;
requests reject redirects and have a five-second timeout and 16 KiB response cap.

`MIDTRANS_SANDBOX_PAYMENTS` is a comma-separated subset of `bca_va,bni_va,bri_va,
permata_va,echannel`; the engineering sandbox default is `bca_va`. Credit-card,
wallet, store-payment and alias groups are not silently enabled. This test
allowlist is not Owner approval of production methods, pricing or timing.
Follow-up #45 uses [Snap Redirect](CUSTOMER_PAYMENTS.md), so a browser client key
is unnecessary for that handoff or backend token creation. Never put server keys in `NEXT_PUBLIC_*`, command arguments,
request/audit logs, issue/PR text or test output.

**Credentials alone do not open public checkout.** Normal bootstrap supplies no
synthetic allocator, so `POST /api/reservations/checkout` still fails closed with
`503 CHECKOUT_NOT_READY`. An explicitly injected allocator/fixture can exercise
the sandbox engine in isolated non-production tests. Production rejects that
injection. A reviewed scheduling adapter, verification/reconciliation and frontend
gates must be complete before the public workflow is enabled.

## Durable command sequence and exact expiry

1. Normalize/validate the guest command and its stable idempotency key as in #32.
2. Under Product-first READ COMMITTED locking, create the customer/agreement,
   exact 30-minute hold, all units, checkout key and audit. Prepare a PENDING
   MIDTRANS DP/FULL attempt plus NEW initiation in **that same transaction**.
   Attempt amount is the immutable server quote's `initial_payment`; the manual
   deposit is excluded. Persist unique order, merchant, command/request digests,
   expected absolute expiry and selected methods before any provider call.
3. After commit, claim NEW→SENDING in a short ordered transaction. A durable
   dispatch UUID/time is assigned once; other instances cannot send another POST.
4. Call the real sandbox Snap endpoint with no database locks held. Encode the
   validated integer amount as JSON digits without JavaScript Number rounding.
5. Reacquire Product→Reservation→Payment/initiation, recheck live hold/status/units,
   persist the validated session and append audit, then return only public fields.

The absolute `expiry.start_time` comes from original reservation creation, in
WIB, floored to whole seconds, with 30-minute duration. It never starts on retry
or customer payment-method selection. No relative `page_expiry` overrides it.
The provider minimum window plus request-time budget is checked before sending;
too-late unsent attempts fail safely rather than creating a session beyond the
hold. Original timestamps/deadlines remain immutable; no customer extension is
invented. See the [expiry rules](https://docs.midtrans.com/reference/expire-a-snap-session)
and [Snap custom expiry](https://docs.midtrans.com/docs/snap-advanced-feature).
Actual method expiry/scheduler behavior and late paid-time interpretation still
need the owning payment tests/policy; an expiry request is not release authority.

On success the creation receipt's `payment` is:

```text
{integration_status:READY, payment_id, order_id, status:PENDING,
 snap_token, redirect_url}
```

It contains no merchant/key, guest contact, internal state, raw provider body or
financial verification claim. HTTPS redirect URLs must have the exact sandbox
host, known `/snap/v2|v3|v4/redirection|vtweb/<uuid>` shape and no credentials,
port, query or fragment. The token is a bounded UUID. Legacy #32 hold-only replay
cannot acquire a new payment retroactively. READY replay returns the stored
session only while the same reservation/attempt/hold remains usable, and never
extends expiry. Original request mismatch is still 409 IDEMPOTENCY_KEY_REUSED.

## Failure, compensation and reconciliation handoff

Only one Snap POST can be sent per durable attempt. A cached session is reused
after normal retries; a lost response/process cannot cause a fresh order or an
automatic POST retry. The provider's documented
[creation response](https://docs.midtrans.com/reference/create-checkout-token-api)
does not make every 400 or timeout proof of nonpayment.

- A known unsent failure or first-send 401/403 authentication rejection can
  compensate under Product locking, only if this is the sole unverified attempt
  and the booking has no physical/financial conflict. Reservation becomes
  CANCELLED (or EXPIRED if already past deadline), assignments release together,
  payment becomes FAILED/EXPIRED, and audit/history/idempotency remain intact.
- Transport errors, 400/429/5xx, malformed/oversized/untrusted responses and failed
  final audit remain UNKNOWN. Stock is not silently sold again. A known session
  can be retained privately for recovery without exposing it to the customer.
- If the booking changes during the unlocked provider request, the returned
  session is withheld and recovery evidence is retained; no status/allocation is
  resurrected.
- SENDING has a durable 30-second diagnostic due time so a crashed sender is
  discoverable. UNKNOWN observations are claimed with a 60-second DB schedule;
  concurrent/repeated retries do not flood status requests. These are technical
  diagnostic intervals, not a new hold or outage-release policy.

`reconcile(paymentId)` observes authoritative-host Core status outside locks,
compares expected order/merchant/amount and records only a normalized diagnostic.
It does **not** credit funds or release inventory. In particular, Core 404 does
not prove a Snap session is absent: Midtrans may return it before payment-method
selection. See [provider status lifecycle](https://docs.midtrans.com/docs/transaction-status-cycle).
Due states are indexed for #41's worker; #40/#41 must handle actual verified money,
session/transaction closure, stale observations, bounded recovery and release
authority. Uncertain inventory stays tracked pending resolution, not silently
freed or advertised as an extended customer hold. Deployment remains gated while
that lifecycle and #12 outage decisions are incomplete; this module alone is not
an automatic cleanup scheduler or launch-ready payment workflow.

## Persistence and privacy

`202611080002_snap_initiation.sql` adds only `payment_initiations`, referencing an
initial pending MIDTRANS attempt with a persisted expiry. It stores sandbox
methods, lifecycle/dispatch identity, private session pair, diagnostic code and
due/observed state. Identity and once-known token/redirect cannot be rewritten;
SENDING/UNKNOWN cannot reset to NEW and resend. Down refuses active historical
financial/auth/reservation state or unknown future tables; use forward repair.
The prior migration is not edited and no price, credential or real data is seeded.

Tokens/redirects are private capability data in the backend database, never event
payloads, log fields or booking-status DTOs. Runtime grants/retention remain the
reviewed deployment/operator policy. Database credentials and actual sandbox keys
stay in local secret environment only; `.env` remains ignored by Git.

## Evidence and reproduction

Five adapter/config unit cases cover sandbox-only endpoints/config, exact amount
encoding/absolute expiry, no redirects/unsafe URLs, timeout/response bounds and
unproven 404/mismatches. Thirteen real PostgreSQL/HTTP contract cases cover additive
DDL, atomic prepare/commit before network, unlocked provider calls, cross-instance
retry and stock conflict, definite compensation, three ambiguous response paths,
stale committed dispatch, failed final audit, concurrent reservation change,
a verified manual receipt arriving during provider I/O, bootstrap gates and refusal to charge legacy hold-only receipts. Provider
responses in these automated cases are controlled fixtures, not live gateway tests.

```powershell
npm run check
npm run test:db --workspace be
npm run smoke --workspace be
# Explicit real sandbox call, using local secret env and an isolated test DB:
npm run test:sandbox --workspace be
```

The last command requires `TEST_DATABASE_ADMIN_URL` and sandbox credentials. It
creates synthetic records only in a unique disposable DB, requests one real Snap
session for synthetic IDR 10,000 due now, proves same-key replay makes no second
POST, then drops its own DB. It does not open Snap UI, select a bank method,
transfer money or confirm payment. Output is redacted pass/failure metadata only;
it fails rather than skips if credentials are absent. It is deliberately separate
from CI and normal application data; its helper is not a production enabling path.

On 8 November 2026, the real sandbox token-creation/replay probe passed. That
response used `/snap/v4/redirection/…`; the validator therefore supports the
observed v4 plus documented v2/v3 paths under the same strict sandbox host.
This proves token creation/replay only, not payment/settlement, webhook, expired
VA behavior, production method approval or complete booking-to-payment recovery.
