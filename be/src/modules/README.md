# Backend module boundaries

#43 adds staff receipt and Owner refund command controllers/services/repository.
Shared Product serialization, exact budget checks, immutable proof/command keys,
provider GET verification and atomic audit govern money. Refund commands never
mutate stock or initiate transfers. See `docs/development/MANUAL_FINANCE.md`.

#42 adds the scoped final-payment command/controller, fresh authority checks,
immutable balance-basis/expiry metadata and shared FINAL receipt verification.
It reuses Snap dispatch without initial-hold compensation or inventory mutation;
approved scheduling remains fail-closed. See `docs/development/FINAL_PAYMENTS.md`.

#41 adds durable reconciliation tasks, a sequential lifecycle-managed worker and
shared verified hold release. Network calls stay outside Product transactions;
leases fence stale completion and bounded failures enter audited review. See
`docs/development/PAYMENT_RECONCILIATION.md`; no public force-release route exists.

#40 adds the sandbox notification controller/service/repository in `payments`.
Signature plus authoritative Status API checks precede Product locking; receipts,
normalized dedup/events/audit and same-unit allocator confirmation commit together.
`docs/development/MIDTRANS_NOTIFICATIONS.md` defines late/reversal review, retry behavior and
the separate scheduler/refund/production gates. Existing #38 tables are reused.

#39 adds a fixed-host sandbox adapter, durable initial-payment orchestration and
checkout hook. Provider I/O follows the committed hold/attempt, outside locks.
`docs/development/MIDTRANS_SNAP.md` distinguishes compensation, diagnostic recovery and still-
closed production/verification/frontend gates. No webhook/payment confirmation
or automatic expiry scheduler is implied.

#38 adds payment persistence guards/views and an internal summary repository.
`docs/development/PAYMENT_PERSISTENCE.md` defines identity/refund invariants and the lock/proof/
audit contract for future writers. There is no payment controller, provider client
or authorization bypass; #39–#44 own those business operations.

#33 adds private booking lookup/read/logout in `reservations`, using a separate
booking-scoped cookie, immutable contact snapshots, atomic quotas and redacted
projections. See `docs/development/BOOKING_ACCESS.md`, including the transaction authorizer
required for future scoped commands. This does not enable payment integration.

#32 adds the reservations checkout controller/service/repository and normalization
boundary. `docs/development/CHECKOUT.md` documents the atomic hold engine, creation-only receipt,
idempotency/profile safety and explicit provider/production gates. It creates no
payment or booking-access session; those remain their owning issues.

#31 adds private inventory controller/service/repository commands and history over
the shared allocator. See `docs/development/INVENTORY.md` for authorization, idempotency,
version/conflict guards, immutable evidence and production scheduling gates.

Business modules are added by their own issues: `auth`, `catalog`, `inventory`,
`availability`, `reservations`, `payments`, `operations`, `finance` and `reports`.
The health, auth, catalog and media modules are implemented. Issue #28 adds the
reservation storage contract in migrations. Issue #29 implements the internal
inventory allocation service/repository and Product-first transaction boundary;
Issue #30 adds provisional availability HTTP on the same allocator; booking and
lookup remain their owning issues. See
`docs/development/RESERVATION_PERSISTENCE.md` and `docs/development/ALLOCATION.md` before adding writers.

Routes/controllers translate HTTP inputs and outputs. Services own business
invariants and use encapsulated repositories for persistence. Add repositories
when a module actually stores data; health has no persistence and needs none.
All authoritative business APIs belong under the Express `/api` router, never
in the Next.js frontend. Inventory writers must share the allocation service
and PostgreSQL locking protocol implemented in #29.

Payment review case queries and explicit Owner resolutions use payments/review controller, service and repository. See [review workflow](../../../docs/development/PAYMENT_REVIEW.md); no automatic refund or inventory bypass.
