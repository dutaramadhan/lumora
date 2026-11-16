# Reservation persistence (#28)

Migration `202611050001_reservation_persistence.sql` adds the storage foundation
for #29/#30/#32/#33/#38. It adds no route, checkout/availability service, payment
ledger, package catalog or commercial seed. Existing binaries remain compatible.
All five new tables start empty; catalog identities and inactive seed units are
preserved.

## Physical contract

| Table                       | Purpose and constraints                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `customers`                 | UUID, bounded name/optional email, unique normalized WhatsApp, creation/update instants. Phone storage uses a `+` and nonzero-leading international digit shape (up to 15 digits); this is not proof of a real WhatsApp account. Accepted local/international inputs and normalization remain #32/#33. No customer account/login is introduced.                                                              |
| `reservations`              | Unique bounded opaque code, customer/product FKs, immutable contact/pricing/policy agreement, finite half-open DATE interval, positive integer quantity, reservation status, version, event/fulfillment fields, optional notes and exact hold deadline. Configuration references existing approval evidence. Money aggregates are stored BIGINT columns generated from canonical-string snapshot components. |
| `reservation_units`         | UUID, same-product reservation/unit composite FKs, unique `(reservation_id,unit_id)`, allocation phase and individual handoff/return/inspection instants. A shared product identity is repeated only to enforce those FKs; no extra inventory pool is created.                                                                                                                                               |
| `maintenance_blocks`        | Same-product unit FK, finite half-open interval, ACTIVE/CANCELLED state, bounded reason, version, actor and cancellation evidence. Conflict/role/audit commands remain #31.                                                                                                                                                                                                                                  |
| `checkout_idempotency_keys` | Unique `(command_scope,key_digest)`, canonical request digest, reservation result reference and creation instant. Only lowercase 64-hex digests are stored, never raw keys, requests or session tokens. Records are immutable; no automatic cleanup/retention policy is inferred.                                                                                                                            |

Indexes cover customer booking history, product/period/status, pending hold
expiry, configuration/adjustment FKs, reservation-unit lookups, active unit
maintenance periods, actors and idempotency result references. One additive
unique key on `inventory_units(product_id,id)` supports composite FKs; the
existing product/unit identity guards and two-unit cap remain unchanged.

Reservation status excludes payment-review and aggregate payment states. No
`payment_status`, receipt or outstanding cache is stored here. Payments/refunds
remain #38 and the corresponding services. Global condition/activation is also
independent of a particular allocation or its inspection evidence.

## Atomic unit cardinality, not overlap allocation

Deferrable, initially-deferred constraint triggers require **exactly quantity
distinct unit rows at commit**. This permits a reservation and both units to be
inserted in one transaction, but rejects missing, excessive or duplicate units
without leaving partial reservations. Child and parent changes serialize on the
reservation row (`FOR NO KEY UPDATE`) before counting. Tests cover concurrent
parent/child writes rather than relying on an unlocked count/check.

CANCELLED/EXPIRED reservations must have only RELEASED/CLEARED rows at commit;
status and release therefore change together. A returned unit is not cleared
until it has a finite, chronological inspection timestamp. A handed-over unit
cannot be marked RELEASED before inspection clearance. Recorded physical
instants and handed-over unit identity cannot be rewritten/deleted. Pre-handoff
reassignment/replacement may retain exact cardinality within a transaction;
the future command service must lock/revalidate eligibility and audit it.

**This is not overlap protection or a reservation state machine.** Two different
bookings can reference the same unit across different intervals. #29 must lock
the Product first, then idempotency/Reservation/unit rows in the established
order, and run fresh overlap/maintenance/condition/inspection queries for every
writer. Do not expose generic table writes as public/Admin booking commands.
No EXCLUDE extension or time-dependent expiry predicate is added. #37 owns the
broader simultaneous-last-unit/maintenance/payment contention proofs.

## Agreement, contact and exact values

- Pricing JSONB is bounded, version 1 and uses canonical integer-string money
  components within BIGINT bounds. Initial quote dates/duration/quantity and
  fulfillment method must match the inserted reservation. `rental_total`,
  `dp_due`, and `deposit_expected` are generated stored BIGINTs, so indexed/query
  aggregates cannot drift from the immutable snapshot. Rental total/DP are
  positive; expected deposit is nonnegative. The constraint is not a second
  pricing engine: #25/#32 still validate current approval, rates, fees, readiness
  and authoritative calculations.
- Policy JSONB has the same configuration/terms version and copies the sealed
  revision's actual terms. Nonzero adjustment needs existing authorization for
  that exact revision and pricing snapshot. Historical approval FKs do not prove
  a revision is currently published or production-ready; #32 must recheck those
  conditions under its command locks. Tests use explicit synthetic policy
  fixtures through privileged SQL in isolated databases, never public approval.
- Booking-time contact fields are immutable, including normalized WhatsApp
  matching the linked customer at creation. Later profile edits cannot change
  historical contact or paired-lookup proof. #33 must use the reservation's
  contact snapshot for lookup, not a mutable customer profile. PII remains
  backend-only; no new logs or HTTP projections expose it.
- Reservation identity/code, customer/product reference, creation/deadline and
  original agreement are immutable. A later reschedule retains the original
  agreement even when current dates/quantity change; #48 must own any explicit
  amendment/price decision and audit. No reschedule/cancellation API or fee rule
  is implemented here.
- DATEs stay `YYYY-MM-DD`; timestamp instants retain UTC/microsecond precision
  through the existing pool parser. Finite bounds reject infinity/BC/out-of-range
  years. Event-date relationship to rental dates remains an Owner decision.

One day used on 5 November is `[2026-11-05,2026-11-06)`; usage 5–8 November is
`[2026-11-05,2026-11-09)`, four days. Nothing here approves return hours, buffer,
end-day reuse, a tariff or maximum rental duration.

## Writer integration for later issues

#29 now supplies the shared Product-locked transaction and allocator described in
[ALLOCATION.md](ALLOCATION.md). Use that entry point rather than copying its SQL
into a public/Admin command. The remaining references below describe the
responsibilities of upcoming writers; they do not enable routes or production
scheduling policy.

Within the product-first transaction, #32 can choose the reservation UUID and
insert its idempotency reference before the reservation: that FK is deferred.
Insert the agreement plus all requested unit rows before commit; any error must
roll back the whole command. A duplicate key cannot silently retarget an old
result or request digest. #32 owns replay/changed-body HTTP behavior.

For a 30-minute hold, capture a single database instant after acquiring the
required locks and use it for both `created_at` and
`hold_expires_at = created_at + interval '30 minutes'`. Do not calculate the
deadline with an independent application clock or extend it on retries.
AWAITING_PAYMENT requires a deadline; directly confirmed/manual reservations
may have none. Provider verification/reconciliation and outage policy still
govern safe expiry/release; elapsed wall time alone is not release authority.

Packages are intentionally not modeled ahead of #91. When that contract exists,
use a reviewed forward migration for package identity/version/content snapshots
and any new snapshot version; preserve existing version-1 history. Package
choice must still refer to the same standing pool. #91/#92 are not implemented
or silently made hard blockers by this migration.

## Migration, rollback and verification

Use the existing manual/development/release migration commands and separate
runtime/migrator credentials described in DATABASE/README. This file does not
modify applied migrations, create databases, seed customers/bookings/credentials
or run DDL from HTTP routes. Normal production startup still performs no DDL.

The down migration refuses application data, changed foundation state and
later-domain tables. On an untouched foundation it removes only its own five
tables, functions and inventory composite key without CASCADE. Populated
installations need backup/reviewed forward repair. Failed up rolls back both
the preceding ALTER and migration history; the integration test repairs only
its own empty synthetic table-name collision before retrying.

`npm run test:db --workspace be` includes the reservation persistence suite on
unique disposable PostgreSQL databases. It exercises empty replay, populated
down refusal, partial-migration failure/retry, finite/invalid dates, quantity
cardinality, identity/FKs, precise money/instants, immutable agreements,
policy/contact/adjustment proof, independent partial return/inspection,
maintenance, idempotency atomicity and cross-connection serialization. Run
`npm run check` and `npm run smoke --workspace be` too; release smoke validates
the compiled SQL artifact with production-only dependencies.

References: [PostgreSQL 17 constraint triggers](https://www.postgresql.org/docs/17/sql-createtrigger.html),
[PostgreSQL 17 constraints](https://www.postgresql.org/docs/17/ddl-constraints.html),
[contract decision §§5–7](decisions/0018-mvp-contracts.md).
