# Payment acceptance evidence (#47)

Scope: [PRD](../PRD.md) AC-05–AC-08, PAY-01–PAY-06. This guide records engineering
acceptance, not production readiness or approval of the open business policies
in #12. It adds no endpoint, migration, financial writer or automatic refund.

## Repeat the real sandbox journey

Install from the repository root with `npm ci`. Use the private root `.env` for
Midtrans sandbox server key/merchant ID. Provide TEST_DATABASE_ADMIN_URL for the
separate disposable-test PostgreSQL cluster as described in the root README.
The harness generates unique test DB names and never migrates/drops the admin DB;
this command never uses the ordinary application or marked local sandbox DB.
Playwright comes from the existing frontend workspace dependency. Install its
Chromium browser, or select an installed supported channel (Edge example below).

```powershell
$env:PLAYWRIGHT_CHANNEL = 'msedge'
# TEST_DATABASE_ADMIN_URL must already be set privately for the test cluster.
npm run test:sandbox:payment --workspace be
```

This explicit operator command is excluded from offline CI. It opens real Snap
sandbox pages, inquires/pays synthetic BCA virtual accounts in the
[official bank simulator](https://simulator.sandbox.midtrans.com/bca/va/index),
then polls authenticated Midtrans Status API. No real bank transfer is involved;
see [Midtrans's sandbox instructions](https://docs.midtrans.com/docs/testing-payment-on-sandbox).
The probe pins BCA for its own fixture without modifying application settings.

Each receipt passes the existing internal reconciliation verifier and allocator,
with a second fresh provider observation to check deduplication. No browser
assertion establishes payment truth. HTTP checkout and same-key replay are real;
final initiation uses the same application service with an authenticated,
code-plus-WhatsApp scoped booking session. Each fixture starts unpaid: no DP,
settlement or provider response is fabricated for this live probe.

Only a normalized success/failure stage is printed. No key, bank number, token,
redirect URL, order ID, customer record, raw provider/browser error, screenshot,
trace or recording is saved. Temporary DBs are dropped in cleanup. A failed probe
does not manufacture successful evidence; provider test transactions can remain
in the merchant sandbox history. Navigation/status requests are bounded.

## Observed on 8 November 2026

Executed against real Midtrans sandbox with PostgreSQL 17 and installed Edge:

| Journey                                     | Authoritative result after duplicate observation               | Inventory               |
| ------------------------------------------- | -------------------------------------------------------------- | ----------------------- |
| DP for two units, synthetic rental Rp20,000 | CONFIRMED; net paid 10,000; outstanding 10,000; review funds 0 | Same two units RESERVED |
| Distinct FINAL order, Rp10,000              | CONFIRMED; net paid 20,000; outstanding 0; review funds 0      | Same two units RESERVED |
| Separate FULL checkout, Rp20,000            | CONFIRMED; net paid 20,000; outstanding 0; review funds 0      | Same two units RESERVED |

Both initial and final same-key replays returned the stored payment session.
The synthetic expected refundable deposit is excluded from rental receipts.
Output event: `midtrans_sandbox_payment_acceptance`, with `dp`, `final`, `full`,
`confirmed`, `exact_balances` and `duplicate_observation` all true.

## Automated acceptance map

Run `npm run check`, `npm run test:db --workspace be`,
`npm run smoke --workspace be` and `npm run smoke --workspace fe`.
Provider responses in these offline tests are controlled fixtures, with real
PostgreSQL transactions and actual HTTP routes where applicable.

| Issue criterion / PRD                                                           | Executable evidence                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DP/full/final/manual/refund balances, independent booking state (AC-08)         | `payment-persistence.integration.test.ts`, `final.integration.test.ts`, `manual-finance.integration.test.ts`, `customer-payments.integration.test.ts`; new `payment-acceptance.integration.test.ts` combines gateway DP → manual FINAL → pending/verified manual refund and retries without changing reservation version/unit assignments |
| Forged, malformed, duplicate, late, out-of-order, capture/settlement (AC-05/06) | `notification.integration.test.ts`: signature/body denial, server verification failures, eligible versus challenged capture, concurrent duplicate deliveries, stale pending, late/reassigned stock, reversal quarantine and audit rollback                                                                                                |
| Duplicate checkout/creation failure (AC-07)                                     | `snap.integration.test.ts`: same-key once-only dispatch, definitive rejection compensation, timeout/uncertain SENDING recovery across service instances, final-audit rollback and manual-money race; `final.integration.test.ts` covers uncertain final initiation                                                                        |
| Abandoned holds, timeout/restart, webhook/job races (AC-05/07)                  | `reconciliation.integration.test.ts`: durable lease claims/fencing/restart, bounded outage/auth denial, 404 without release authority, cancellation/recheck, quantity-two atomic release, concurrent webhook money/checkout, late review and audit rollback                                                                               |
| Customer/Admin payment UI failures                                              | `fe/test/payments.browser.mjs` and `fe/test/payment-admin.browser.mjs`: protected reads, explicit same-key retry, refunds/review permissions, private evidence and responsive interaction; included in frontend smoke                                                                                                                     |

The new mixed-source regression verifies that a refund request changes no money,
Admin cannot verify an Owner-only refund, repeated receipt/refund commands count
once, verified refunds reopen the exact outstanding balance, and original receipt
rows plus operational booking/allocation remain intact. The actual run totals and
CI links are recorded in the implementation PR.

The 8 November run passed lint/format/type checks, 79 unit/tooling tests, 201
PostgreSQL integration tests, four backend smoke tests and eleven frontend
smoke/browser journeys. The documented live sandbox command was also executed
successfully after the probe's final code review.

## Boundaries still requiring deployment/provider verification

- The real settlement journey uses trusted operator reconciliation, like
  `sandbox:sync`. It does **not** prove public provider-to-webhook network delivery.
  A Status API response is not a webhook payload; its signature must not be reused
  to assert webhook delivery. Signature/HTTP-handler behavior is tested offline.
- Real Snap cancellation previously returned HTTP 401. Successful cancellation
  remains controlled-test evidence; denial retains stock with bounded retry/review,
  never unsafe automatic release. See [reconciliation](PAYMENT_RECONCILIATION.md).
- No live bank-confirmed refund or provider refund POST is claimed. Refund ledger,
  identity/proof validation and denial behavior are automated evidence; manual
  refund verification records an actual operator-attested transfer. See
  [manual finance](MANUAL_FINANCE.md). No automatic transfer was added.
- Synthetic prices, zero turnaround and final-payment deadlines exist only in
  test fixtures. Approved production policy, public callback reachability and
  provider access remain release checks (#12/#67); production gates stay intact.

For an interactive preserved local database instead of disposable fixtures, use
[the local customer sandbox](LOCAL_SANDBOX.md).
