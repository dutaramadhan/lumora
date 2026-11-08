# Inventory contention evidence (#37)

This slice verifies PRD AC-01–04 and BR-04/06 without changing production
behavior, schema or API contracts. Existing eligibility tests remain part of
the evidence; six new cases add separate Node processes around real routes.

## Process and lock proof

`be/test/contention.integration.test.ts` creates a unique disposable database,
applies migrations and prepares synthetic content/configuration/session fixtures.
Two workers have distinct OS PIDs, pools and ephemeral HTTP listeners. They mount
the actual authentication, checkout and Admin inventory routers/services and the
shared allocator. The helper refuses non-test mode and non-`lumora_test_<uuid>`
targets. URLs travel through IPC, never argv/logs. There is no production flag.

A third connection holds Product FOR UPDATE before both HTTP commands start.
The observer polls `pg_stat_activity` and `pg_blocking_pids` until two distinct
worker connections are waiting on Product and their wait graph reaches the gate.
Queued tuple-lock blockers are included. Only then is the gate committed and
both responses awaited. The test does not assume which worker wins or use an
arbitrary delay as evidence of contention. Observation is bounded below the
existing SQL timeout; no provider request occurs under a lock.

| Cross-process case                                      | Required result                                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Two independent keys, last unit                         | One 201 and one exact `409 INVENTORY_NOT_AVAILABLE`; one customer/agreement/key/allocation and exact 30-minute hold |
| Public checkout versus authenticated maintenance        | One success; rejected command leaves no partial state or command key                                                |
| Public checkout versus authenticated deactivation       | One success; no committed booking for the deactivated last unit                                                     |
| Quantity two with one eligible unit versus maintenance  | Checkout 409 with zero customer/agreement/key/allocation; maintenance commits and blocks later quantity one         |
| Same checkout key/payload in both processes             | 201/200 with identical immutable receipt; one hold and checkout audit                                               |
| Quantity two with two eligible units versus maintenance | Exactly two allocations or none; one winning command                                                                |

Committed SQL assertions additionally reject overlapping live same-unit claims.
Cleanup releases the gate, settles pending requests, closes both workers/pools
and only then drops the harness-owned database.

## Complete eligibility evidence

These real PostgreSQL suites are included in `test:db`; source test names contain
the detailed executable scenarios.

| Requirement / risk                                                | Existing evidence                                                                                                                       |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| AC-01, single/four-day periods, half-open adjacency               | `allocation.integration.test.ts`: deterministic quantity/period/adjacency; `availability.integration.test.ts`: provisional HTTP results |
| Invalid calendar/reversed periods/quantity                        | Allocation malformed-input case; checkout validation/unit and HTTP cases                                                                |
| AC-02/03, inactive/unknown/GOOD/MINOR_DAMAGE/DAMAGED, maintenance | Allocation condition/maintenance exclusion and cancellation case                                                                        |
| Delayed return, pending inspection, per-unit clearance            | Allocation inspection/overdue/early-clearance case                                                                                      |
| Future-out permission and turnaround                              | Allocation explicit synthetic scheduling case; missing/production policy fails closed                                                   |
| Past-deadline hold versus terminal release                        | Allocation unreconciled-hold/expired-allocation/atomic-release case; checkout receipt remains historical after release                  |
| Quantity two/audit/reschedule rollback                            | Allocation and checkout failure cases preserve original agreements/assignments                                                          |
| AC-04/BR-06, shared contention/idempotency                        | Existing allocation/inventory/checkout concurrency cases plus six process-isolated HTTP cases above                                     |

Fixture “verified release” is a privileged transaction simulating a future
authoritative result, not an implemented provider check. A deadline alone never
frees stock. Expired/cancelled reservation and allocation release commit together.
Actual verification, reconciliation and late-paid review remain #39–#44/#47.

## Owner and production limits

#12 still owns operational hours, lead time, buffer and permission to book future
dates while a unit remains out. Zero-buffer adjacency is explicitly synthetic,
not approved physical handoff. Overdue/uninspected units remain blocked; no minor
damage serviceability or repair bypass is approved by these tests.

Commercial fixture values use the existing PRODUCTION contract label only to
exercise approval/quote gates inside a unique disposable database. Actors, terms,
rates and scheduling are synthetic, never real approvals or application seeds.
Normal bootstrap has no synthetic scheduling switch; public hold-only checkout
remains `CHECKOUT_NOT_READY`. The Admin paths tested here are implemented inventory
commands, not the future manual-reservation endpoint (#48). Inspection/repair
commands (#54), packages (#91), payment and launch readiness remain separate.

## Reproduction

Set `TEST_DATABASE_ADMIN_URL` for a dedicated PostgreSQL 17 test instance with
create/drop rights (README). The harness never migrates/drops the supplied admin
database or application `DATABASE_URL`.

```powershell
npm run test:contention --workspace be
npm run test:db --workspace be
npm run check
npm run smoke --workspace be
```

The standard CI PostgreSQL job runs all process tests; missing DB config fails.
On constrained local Windows instances, Node `--test-concurrency=1` can serialize
test files while each race still uses concurrent commands in separate processes.
No application migration or production-data setup is required.
