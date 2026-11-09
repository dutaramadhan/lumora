# Shared transactional allocation (#29)

**Fulfillment extension #52:** `AllocationTransaction.assertHandoff` validates the
complete existing RESERVED unit set without selecting replacements. It applies
the shared full-period condition/collision/maintenance rules but always rejects
prior unreturned/uninspected physical history, regardless of future-allocation
allowances. Clearance must precede now (READY) or each actual handover timestamp.
It retains the same scoped Product transaction and deterministic locks; separate
finance/window gates are documented in [FULFILLMENT.md](FULFILLMENT.md).

`be/src/modules/inventory/allocation.service.ts` is the internal allocation entry
point for future public/Admin booking, maintenance and reschedule commands. Its
repository owns SQL and transaction cleanup. This issue adds no routes, provider
calls, commercial approvals, unit mutation API or new migration. Existing #28
tables and constraints remain unchanged. Public availability is #30; inventory
administration is #31; checkout is #32; reschedule business commands are #48.

## Command integration

#48 adds `cancelFuture` in the same Product transaction and consumes `allocate`
for [manual reservations and safe date edits](ADMIN_RESERVATIONS.md). Cancellation
validates future pre-handoff state and the complete never-handed-over unit set,
then changes status/version and releases units atomically. It grants no refund.
Owner unpaid approval uses `confirmHeld`, retaining its scheduling/deadline/safety
checks. No alternate allocator or production policy is introduced.

#41 adds `releaseExpiredHold` within this same Product transaction. Trusted callers
must already verify all payment/session release evidence. It only expires an
elapsed AWAITING_PAYMENT hold with the complete original never-handed-over HELD
set; it never releases confirmed/physical history or grants a refund. See
[PAYMENT_RECONCILIATION.md](https://github.com/dutaramadhan/lumora/blob/main/docs/development/PAYMENT_RECONCILIATION.md).

#40 adds `confirmHeld` inside this same transaction for verified payment commands.
It rechecks existing eligibility, original live hold and the complete original
HELD set, promotes those rows to RESERVED and the booking to CONFIRMED, and never
chooses replacements. Absent scheduling returns false so genuine money can be
recorded as review without granting stock. See [MIDTRANS_NOTIFICATIONS.md](MIDTRANS_NOTIFICATIONS.md).

#31 now consumes this boundary for [inventory condition/maintenance commands](INVENTORY.md),
with fresh actor/session checks, version/conflict guards and atomic audit/replay.
Maintenance creation uses `assertMaintenance`; condition changes additionally
reject any live allocation or unresolved physical history, rather than converting
the unit flag into date availability. Repair/inspection closure remains separate.

#30 now consumes `available` through the [availability HTTP module](AVAILABILITY.md).
The production wiring supplies no synthetic policy; unresolved scheduling still
fails closed. The earlier future references describe subsequent command owners.

Call `withProduct(productId, async tx => ...)` for one product/booking command.
It starts READ COMMITTED, locks Product FOR UPDATE and then invokes the command.
Fresh eligibility statements run after the lock has been obtained, so a waiter
sees the preceding command's committed allocations/maintenance/condition changes.
Every writer, including condition, inspection, cancellation and payment-driven
inventory changes, must use this boundary. Raw SQL/operator access is privileged;
the service does not turn SQL table constraints into overlap protection.

`tx.client` is for trusted backend command integration, including idempotency,
booking agreement, version/session checks and audit within the same transaction.
It is not a generic CRUD capability for a browser. The calling command must follow
the existing lock order: Product, idempotency, Reservation, units/allocation rows,
then payments where required. Lock multiple rows in UUID order. Keep commands
sequential inside one callback, never nest transactions, acquire a second Product
or retain the client/context after completion. No provider/network work runs in
this callback. Inventory work cannot be entered from a money-only transaction
that already holds payment/booking locks.

- `available({start,end})` reads eligible unit IDs in UUID order without holding
  them for a customer. It takes the same Product boundary; future #30 must project
  a provisional public count without exposing internal IDs/history.
- Insert/reload the validated booking agreement with the same `tx.client`, then
  `allocate(reservationId)`. The service locks/reloads that product's reservation,
  checks a pre-handoff status and unelapsed hold where applicable, selects enough
  units and replaces only pre-handoff assignments as HELD/RESERVED. Physical
  handoff history cannot be replaced. Only this reservation is excluded from
  conflict checks; client-supplied dates/quantity/unit choices are not trusted.
- `assertMaintenance(unitIds,{start,end})` checks real same-product identities,
  overlapping allocations/maintenance and unresolved physical history before the
  caller inserts its maintenance rows. A damaged unallocated unit can be repaired;
  maintenance creation does not require rental serviceability. Inspection/repair
  workflows and authorization remain #31/#45–#47.

The callback must let failures propagate. The repository rolls back on any error,
including failed audit and commit-time constraints, and always releases its
connection. Quantity two either commits two rows or returns `409
INVENTORY_NOT_AVAILABLE` with no partial agreement/assignments. A future reschedule
command updates current dates/count and calls the same allocator in this callback;
on failure the old dates/assignments survive. Immutable original agreement
snapshots are preserved; no reschedule fee/amendment policy is invented here.

There is no automatic callback retry: replaying an arbitrary callback could repeat
external side effects. Future idempotent commands may retry the entire transaction
on `40P01`/`40001` with a bounded policy, never an individual SQL statement or a
provider call under locks. Current pool connection/statement/query deadlines still
apply. A timeout fails the command; it never grants stock.

## Eligibility and unresolved production policy

Only active GOOD units qualify. Unknown, inactive and DAMAGED units fail closed.
MINOR_DAMAGE is also withheld pending explicit serviceability/inspection approval;
the enum alone grants no permission to rent a damaged item. No Owner/manual bypass
exists. This is a conservative safety gate, not a new commercial damage policy.

Non-RELEASED allocations on non-CANCELLED/non-EXPIRED bookings block intersecting
periods. CLEARED physical history does not erase the original booked interval or
approve early reuse. Active maintenance also blocks. Periods use local Asia/Jakarta
calendar DATEs and `start < existing_end AND end > existing_start`. One usage day
5 November maps to `[5,6)`; 5–8 November maps to `[5,9)` (four days).

Holds past their deadline still block until the future verified reconciliation
command actually expires/releases them atomically. No query silently frees an
uncertain payment, and `allocate` cannot renew a timed-out hold (`409
PAYMENT_EXPIRED`) or resurrect a terminal reservation. Provider calls, expiry
authority and late verified PAID_NEEDS_REVIEW handling remain payment issues.

Handed-over units without inspection clearance block regardless of an old scheduled
end or reservation-level return. Returned-but-uninspected and overdue units always
block affected allocation decisions. Overdue compares scheduled DATE end with
`clock_timestamp() AT TIME ZONE 'Asia/Jakarta'`; timestamp instants remain UTC.
Clearance is per physical unit, independent of global condition and payment state.

#12 has not approved hours, lead time, turnaround or the precise permission to book
future dates while a unit remains physically out. Consequently there is **no
production scheduling configuration or production enabling path in this issue**.
Absent policy, or `NODE_ENV=production`, returns `503
BUSINESS_CONFIGURATION_REQUIRED` for eligibility/allocation/maintenance checks.
The service is not wired into an HTTP route or enabled through environment defaults.
Pricing terms are never parsed as scheduling approval.

Tests explicitly inject a copied `SchedulingFixture` with literal
`purpose:'SYNTHETIC'`, integer `turnaround_days` (bounded 0–366) and explicit
`allow_future_unreturned`. This cannot be supplied by an HTTP request. These
values have no production meaning. The fixture adds a turnaround gap on either
side of an existing booking/maintenance interval (a gap equal to the configured
days, not double the gap). With the synthetic future-return permission true,
an ongoing, not-overdue unit may be scheduled after its expected end; a returned
uninspected or overdue unit still cannot. Zero buffer proves half-open arithmetic,
not approved adjacent-day handoff. A future reviewed policy adapter must replace
this gate after #12 decisions, with hours/timezone/lead-time tests, before launch.

Package identity never selects another inventory pool. #91 later stores package
snapshots; every package's agreement still allocates the same Product/two standing
units. No accessory inventory or duplicate allocator is introduced. Actual
cross-package payload integration is deferred until that contract exists.

## Verification

#37 adds [process-isolated HTTP contention evidence](INVENTORY_CONTENTION.md)
using the real checkout and authenticated inventory routes. It observes actual
Product lock wait graphs and checks committed overlap, quantity and idempotency
invariants across two workers. Existing eligibility cases below remain part of
the full evidence; their synthetic policy is not a production approval.

`npm run test:db --workspace be` includes isolated real PostgreSQL tests for
one/four-day and adjacent intervals, unit condition/maintenance, partial return,
inspection and overdue gates, explicit synthetic buffers, stale holds,
quantity-two rollback, audit failure, successful reallocation and failed
reschedule, maintenance/booking contention and simultaneous last-unit requests.
The latter starts a second connection while the first retains Product, then
proves it sees the committed winner and receives 409. Also run `npm run check`
and `npm run smoke --workspace be`; CI executes the full DB suite on PostgreSQL 17.
