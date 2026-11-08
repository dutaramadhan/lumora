# Pending-payment reconciliation (#41)

Follow-up #42 implements [scoped final attempts](FINAL_PAYMENTS.md). This worker
still owns initial holds; uncertain final capabilities block replacement and need
explicit reconciliation/review, rather than being treated as rental-hold expiry.

Implements PRD PAY-05, BR-07 and AC-05–07 using the shared payment verifier and
Product-first allocator. Backend bootstrap starts one sequential worker when
sandbox credentials are configured. Multiple backend instances may run workers;
database leases and final transaction fencing coordinate them. No public job
endpoint, production provider, real prices or scheduling approval is introduced.

## Scheduling and recovery

Migration `202611080003_payment_reconciliation.sql` adds one durable task per
reservation. Discover up to 100 previously unqueued overdue holds, overdue initial
provider attempts or due ambiguous/stale initiations. A batch claims at most ten
tasks sequentially. Each claim commits a random lease token, 120-second deadline,
incremented attempt counter and redacted audit before network work. `SKIP LOCKED`
prevents concurrent claims; a crashed process's lease can be reclaimed. An old
lease cannot finish a task or release stock after replacement.

The loop runs at startup, then 30 seconds after each completed batch, without
overlapping itself. Shutdown clears the timer, aborts in-flight worker requests
and waits for work to settle before closing the pool. Queries and provider calls
retain their existing deadlines. No request, provider body, capability, server
key or customer contact enters worker logs.

WAITING retries use 30, 60, 120, 240, 480, 960, then at most 1800 seconds. The eighth
attempt ends in REVIEW if still unresolved; a crashed eighth lease also becomes
audited REVIEW without a ninth request. Review retains stock and never fabricates
a timeout permission to release. This is a technical retry budget, not an approved
outage/grace policy. Owner decisions remain #12; explicit financial review resolution is documented in [PAYMENT_REVIEW.md](PAYMENT_REVIEW.md).

Task states WAITING/RUNNING/DONE/REVIEW, attempts, next deadline, last normalized
reason and timestamps are queryable in `lumora.payment_reconciliation_tasks`.
Each start/retry/review/completion also enters activity history. Normalized
authoritative payment observations use source RECONCILIATION and share dedup with
webhooks. No dashboard is claimed here; the Admin reconciliation UI remains #44.

```powershell
# Operator one-shot batch, backend private .env and migrated database required:
npm run payments:reconcile --workspace be
```

The command prints only processed count and task-state totals. It does not bypass
verification, force review release, reset attempts or grant operator permissions.
Database access is privileged. Production startup still performs no DDL.

## Payment and release authority

1. Snapshot a task under Product → Reservation → units → Payment → task locks;
   commit before provider work. Verified/review funds prevent automatic expiry.
2. Fetch authoritative status from the fixed sandbox host. Reuse #40 identity,
   merchant, exact amount, transaction, fraud and monotonic receipt logic.
   Money found after hold expiry becomes PAID_NEEDS_REVIEW, never replacement stock.
3. Before expiry, observe only; never cancel an active hold. A never-dispatched
   NEW attempt has no external capability to revoke. Lost SENDING/UNKNOWN tokens
   with status 404 are uncertain and retry toward review, not automatic release.
4. For a verified pending VA/echannel transaction only, request Core cancellation,
   then fetch status again. Never cancel captured/authorized cards. Core cancel
   cannot substitute for a refund. Other unsupported methods enter review.
5. Revoke the known Snap session too: a terminal Core transaction or 404 alone
   cannot prove that the page cannot start another method. Accept a bounded
   authenticated successful cancellation or the documented exact already-cancelled
   response, then re-fetch status. Not-found may support release only together
   with revocation of that same known capability and no attached transaction.
6. Under fresh Product-first locks, check the current lease, expired
   AWAITING_PAYMENT state, **all** payments, absence of verified funds, unchanged
   initiation identities and complete proof coverage. New/changed attempts retry;
   manual or unsupported evidence requires review. No provider call holds locks.
7. Shared `releaseExpiredHold` requires the complete original HELD set with no
   physical handoff, expires the reservation and releases all units atomically.
   Unsent/unpaid PENDING attempts become EXPIRED; already verified terminal attempt
   states are preserved. Release event, audit and DONE/RELEASED commit together.
   Failed audit rolls back release and its dedup record.

Confirmed allocations never release. Concurrent webhook/manual money is rechecked
before final mutation. A late receipt after release is recorded as review without
resurrection. Cancellation or expiry never implies a refund. Legacy holds with no
payment attempts can expire locally because the original hold-only workflow made
no provider call. An uncertain provider attempt cannot use that exception.

**OPEN DECISION:** there is no paid-time grace extension, automatic outage release
or automatic review reclassification. These require owner decisions and separate
authorized workflows. A review task is retained, visible inventory, not an orphan
silently freed by a deadline. Final-payment scheduling remains #42.

## Verification and provider limitations

```powershell
npm run check
npm run test:db --workspace be
npm run smoke --workspace be
# Explicit live sandbox probe; needs credentials + isolated test admin DB:
npm run test:sandbox:reconciliation --workspace be
```

Fifteen real PostgreSQL cases cover migration rollback/down/replay guards,
same-unit quantity-two release, pending cancellation/recheck, late funds, lost
capabilities, bounded outages/authentication failures, identity mismatch,
unsupported card cancellation, never-sent/physical gates, concurrent lease claims,
crash recovery/fencing, exhausted lease, audit rollback/retry, webhook/checkout
contention, confirmed allocation preservation and post-release late receipts.
Controlled provider responses supply successful cancellation and settlement
evidence; two unit cases check bounded retries, shutdown and cancellation decoding.

On 8 November 2026 real sandbox Snap creation succeeded, but its cancellation
endpoint returned HTTP 401 for both the cancellation-page header example and
standard API Basic authentication. The implementation consistently uses standard
Basic auth; it does not retry alternate credentials automatically or accept 401
as proof. The explicit probe correctly fails at this boundary. Cancellation/retry
success **has not been proven against the live sandbox** and
requires provider access clarification before launch (#67). Subsequent
[acceptance #47](PAYMENT_ACCEPTANCE.md) proved real BCA settlement/confirmation,
but does not change this cancellation limitation. Worker tests prove
that this denial retains the hold with bounded retry/review. No dashboard settings,
tunnel or production provider access was changed.

Official references checked:

- [Cancel a Snap session](https://docs.midtrans.com/reference/cancel-a-snap-session)
- [Page versus method expiry](https://docs.midtrans.com/reference/expire-a-snap-session)
- [Cancel pending transactions](https://docs.midtrans.com/reference/cancel-transaction)
- [Authoritative status](https://docs.midtrans.com/reference/get-transaction-status)
