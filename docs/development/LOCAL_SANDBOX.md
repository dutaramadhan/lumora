# Local customer checkout sandbox (#114)

This explicit development mode lets an operator exercise the customer UI against
real Midtrans **sandbox** sessions without approving production business policy.
It uses a separate `lumora_sandbox` database on the same local PostgreSQL cluster.
The ordinary DATABASE_URL database and `.env` values are not rewritten.

## Setup and start

Use the existing Node/npm versions, running local PostgreSQL and ignored root
`.env` with backend DATABASE_URL, auth/PUBLIC_ORIGIN and Midtrans sandbox keys.
PUBLIC_ORIGIN must be the loopback frontend origin (normally
`http://127.0.0.1:3000`), HOST must be 127.0.0.1, PORT 3001 and NODE_ENV development.
Do not paste keys into chat, commands, source or screenshots.

```powershell
# LOCAL_SANDBOX_ADMIN_URL is an ignored environment variable for a privileged
# local PostgreSQL connection on the same host/port as DATABASE_URL.
# Set it privately; the app itself continues using the normal restricted DB role.
npm run sandbox:setup
# Stop the ordinary local frontend/backend first to free ports 3000/3001.
npm run sandbox
```

Setup creates only the exact database `lumora_sandbox`, owned by DATABASE_URL's
restricted role, applies reviewed migrations and explicitly seeds synthetic data.
It refuses an existing unmarked database rather than overwriting it. Repeating
setup on a completed marked sandbox preserves bookings and configuration. There
is no automatic reset/drop command. A partially failed unmarked setup requires
inspection; it is not silently reseeded or deleted. The privileged admin URL is
used for database provisioning only, not passed to frontend processes.

`sandbox` verifies the ready marker before opening either server. It runs both
applications, with a visible MODE SANDBOX banner and a SANDBOX product name/terms.
Frontend receives only required OS/development variables, never backend database,
session or Midtrans secrets. Ctrl+C stops this runner's own child processes.
Stopping/restarting preserves the sandbox database. To return to ordinary local
data, stop sandbox and start the usual frontend/backend development commands.
No migrations/seed run as part of normal or sandbox server startup.

## Synthetic fixture

- Two GOOD/active physical standing units, one shared pool.
- Pickup only; durations 1–4 days; explicit synthetic rates Rp10,000 per unit for
  one day, Rp20,000 for two, Rp30,000 for three, Rp40,000 for four.
- Synthetic DP 50%; expected manual deposit Rp1,000 per unit, excluded from Snap.
- Zero turnaround days and conservative unreturned-unit safety are engineering
  fixtures. No production scheduling/late-return permission follows.
- Final payment uses the existing synthetic 30-minute attempt fixture and a
  deadline 24 hours after sandbox server startup. Restart changes that fixture's
  deadline; existing attempt/basis checks can require reconciliation rather than
  exposing an old capability. This is not an approved commercial deadline.

The existing public quote schema requires the configuration purpose label
PRODUCTION and publication/approval records. This seed uses that **contract label
only inside the isolated marked engineering database**, with every name/term
explicitly synthetic; it is not Owner policy approval or a production seed.
The ephemeral fixture actor is disabled, its session revoked and random password
unusable to the operator after setup. Ordinary Admin credentials/data are not
copied into this database. This mode is for customer checkout testing, not a
claim that Admin operational work is finished.

## Test through the UI

1. Open `http://127.0.0.1:3000` and check the MODE SANDBOX label.
2. Choose one usage day or a 1–4-day inclusive range, quantity within seeded stock, then checkout.
3. Use synthetic name/WhatsApp/event details and pickup. Review the quote, consent
   to the clearly synthetic terms, choose DP/full and submit. Keep the booking code.
4. Click **Buka pembayaran Midtrans**, choose BCA Virtual Account and copy its
   **sandbox** VA number. Opening a Snap page alone does not create a receipt.
5. In the [official BCA sandbox simulator](https://simulator.sandbox.midtrans.com/bca/va/index),
   inquire using that VA and complete the test payment. Midtrans documents this
   procedure in [Testing Payment on Sandbox](https://docs.midtrans.com/docs/testing-payment-on-sandbox).
   No real bank transfer is needed.
6. Localhost cannot receive public provider webhooks. In a terminal at repo root,
   run the scoped operator sync command with the saved code:

```powershell
npm run sandbox:sync -- KODE_BOOKING
```

7. Return to booking, verify code + the same synthetic WhatsApp, and refresh.
   A safe verified initial payment should show CONFIRMED and the actual rental
   credit. DP leaves a balance; prepare final payment, simulate it and sync again.

Sync is a local operator command, not a public force-paid endpoint. It validates
development/loopback/marked database and sandbox credentials, fetches authoritative
Midtrans Status API responses outside inventory locks, then reuses the existing
merchant/order/transaction/amount/fraud verifier and shared allocator. It never
accepts a browser status assertion, adds fake money, or bypasses late-payment safety.
It prints only normalized reservation/balance results. Duplicate sync cannot add
money twice. A missing/not-yet-created provider transaction or outage reports
unavailable verification; retry after choosing the payment method/provider update.
Requests are bounded to 20 attempts for this booking and do not scan customers.

Complete within the original 30-minute hold. Late paid funds or unsafe inventory
still become PAID_NEEDS_REVIEW; this mode cannot extend holds or force-confirm.
Existing sandbox cancellation restrictions remain in
[PAYMENT_RECONCILIATION.md](PAYMENT_RECONCILIATION.md); a lost/uncertain capability
does not grant release permission. Choose another unused test date if an earlier
test hold is retained; do not clear real allocations by hand.

## Isolation and evidence

The backend refuses the flag in production/test environments, on non-loopback
listener/origin/DB, with ordinary DB names, missing marker or non-sandbox credentials.
A sandbox-named DB without explicit opt-in is also refused. Normal bootstrap
retains CHECKOUT_NOT_READY and final scheduling gates; #12 remains open. The
customer quote decoder now reads the actual Express `{snapshot,readiness}` response,
with the earlier flat fixture shape accepted for compatibility.

Tests cover guard denials, marked-db seed/idempotency, disabled fixture actor,
shared quantity-two stock, normal checkout denial and verified/deduplicated funds.
On 8 November 2026 the actual local UI created a real Snap sandbox session and
loaded the provider page with HTTP 200 using synthetic data. This evidence stops
at handoff: no bank simulation, settlement or public webhook success is claimed.
Subsequent [payment acceptance #47](PAYMENT_ACCEPTANCE.md) verified real BCA
sandbox DP/final/full settlement and backend confirmation in disposable databases.
The Admin workspace is covered by [#46](ADMIN_PAYMENTS.md); this preserved customer
sandbox still has no active Admin fixture account by default.
