# Lumora — PostgreSQL Data Model

> **Status:** Logical schema derived from PRD §9 and invariants in §§5, 8–9. Issue #16 implements the connection/migration foundation; #19 implements User/Admin-session/quota/auth-audit tables. #23 implements product/content/publication and physical-unit foundations; #24 adds media and #25 adds versioned business configuration/quote authorizations. #28 adds customers, reservations, unit allocations, maintenance and checkout-idempotency persistence; allocation/booking APIs and later payment/operational tables remain unimplemented. [Issue #18 contract decisions](development/decisions/0018-mvp-contracts.md) select scalar encoding, session/refund/snapshot support and allocation/locking conventions. Owning domain issues add reviewed physical tables and constraints. No commercial policy is approved by this schema.

## 1. Storage conventions

**Operational ledger reads (#46):** [ADMIN_PAYMENTS.md](development/ADMIN_PAYMENTS.md)
uses existing payments/refunds/events and aggregate views in repeatable-read
transactions after fresh user/session checks. Timestamp/ID keyset cursors preserve
microseconds and scope. No DDL, balance column, financial writer or migration is
added; mutations remain existing audited #43/#44 commands.

**Local fixture database (#114):** [LOCAL_SANDBOX.md](development/LOCAL_SANDBOX.md)
describes explicit creation of `lumora_sandbox` with normal reviewed migrations,
synthetic publication/configuration data and a dev-only `local_sandbox_guard`
marker. This marker belongs only to the isolated fixture database and is not a
production migration. Setup refuses unmarked existing data; normal application
data, real prices/policies and payment evidence are not copied or overwritten.

**Review outcomes (#44):** [PAYMENT_REVIEW.md](development/PAYMENT_REVIEW.md)
documents additive `202611080006_payment_review.sql`: immutable per-reservation
outcomes with actor/media/booking FKs, command/request/state digests and private
before/after unit/payment/refund context. No second money ledger is created.
Shared Product transactions atomically persist safe reallocation, explicit review
credit classification, normalized event and audit. Full-refund closure preserves
original receipt state and allocation. New evidence reopens the financial case;
stored outcomes block destructive rollback.

**Notification writer (#40):** [MIDTRANS_NOTIFICATIONS.md](development/MIDTRANS_NOTIFICATIONS.md)
uses existing payments/events/audit tables with Product-first serialization and
same-transaction normalized dedup, receipt and allocator confirmation. Existing
BIGINT/immutable receipt/unique transaction guards remain unchanged; no migration
or raw webhook storage is introduced. Late/unsafe/reversal funds enter review;
refunds and inventory release remain explicit separate workflows.

**Verification #37:** [INVENTORY_CONTENTION.md](development/INVENTORY_CONTENTION.md) maps
persisted invariants to real eligibility/rollback tests and new process-isolated
checkout/Admin races. PostgreSQL wait graphs prove Product serialization;
committed rows prove no overlap/partial quantity-two state and same-key replay.
No schema migration, policy approval or deadline-driven release is introduced.

- PostgreSQL; entity identifiers are `uuid` (except business codes), with referential integrity via FKs under the #18 baseline.
- Monetary amounts stored as **`BIGINT` integer rupiah**, `CHECK(amount >= 0)` where appropriate; no float currency.
- Rental start/end as `DATE` in business timezone `Asia/Jakarta`; all actual event/created/paid timestamps as `TIMESTAMPTZ` UTC.
- Half-open rental intervals `[rental_start, rental_end)` with `CHECK(rental_start < rental_end)`; overlap test `a.start < b.end AND a.end > b.start`.
- Normalize WhatsApp to agreed consistent format, preferably `+62...` (format recommendation requires validation of accepted inputs).
- Audit important commands and payments; avoid storing raw provider/customer secrets or oversized payloads.
- Status enforcement should be in domain services (and constraints where possible), not unrestricted generic `PATCH`.

## 2. Logical relationship map

```mermaid
 erDiagram
   PRODUCT ||--o{ INVENTORY_UNIT : contains
   PRODUCT ||--o{ RESERVATION : books
   CUSTOMER ||--o{ RESERVATION : places
   RESERVATION ||--|{ RESERVATION_UNIT : allocates
   INVENTORY_UNIT ||--o{ RESERVATION_UNIT : assigned
   INVENTORY_UNIT ||--o{ MAINTENANCE_BLOCK : blocks
   RESERVATION ||--o{ PAYMENT : has
   PAYMENT ||--o{ PAYMENT_EVENT : observes
   RESERVATION ||--o| DEPOSIT : has
   DEPOSIT ||--o{ DEPOSIT_MOVEMENT : records
   RESERVATION ||--o{ DELIVERY : schedules
   RESERVATION_UNIT ||--o{ RETURN_ITEM : inspection
   RETURN_ITEM ||--o{ DAMAGE : describes
   USER ||--o{ ACTIVITY_LOG : performs
```

Diagram deliberately omits some audit actor/references for readability.

## 3. Suggested entities and important fields

| Table | Key fields (proposed) | Integrity / behavior |
|---|---|---|
| `users` | `id`, `email`, `password_hash`, `role`, `is_active`, timestamps | Unique email; role `ADMIN`/`OWNER`; no customer login in MVP |
| `customers` | `id`, `full_name`, `whatsapp_normalized`, `email?`, timestamps | Searchable normalized WhatsApp; PII role-scoped |
| `products` | `id`, `slug`, `name`, `description`, published price policy, deposit policy, active, images | One product initially; published fields owner-controlled |
| `inventory_units` | `id`, `product_id`, `code`, `condition`, `is_active`, `acquisition_cost?` | Unique code; seed `ROTARY-001`, `ROTARY-002`; condition `GOOD/MINOR_DAMAGE/DAMAGED` |
| `maintenance_blocks` | `id`, `unit_id`, `start_date`, `end_date`, `status`, `reason`, timestamps | Valid interval; conflict-checked via product allocation lock |
| `reservations` | `id`, `code`, `customer_id`, `product_id`, `rental_start`, `rental_end`, `quantity`, `status`, `hold_expires_at`, `event_date`, `fulfillment`, `delivery_address?`, `preferred_time?`, `notes?`, `pricing_snapshot`, `policy_snapshot`, timestamps | Unique code; immutable confirmed snapshot; positive INTEGER quantity; optional expiry for non-hold states |
| `reservation_units` | `id`, `reservation_id`, `unit_id`, `allocation_state`, `handed_over_at?`, `returned_at?`, `inspection_cleared_at?` | Exactly one row for each reserved physical unit; no double allocation over active periods |
| `payments` | `id`, `reservation_id`, `type`, `source`, `amount`, `status`, `provider_order_id?`, `provider_transaction_id?`, `expires_at?`, `paid_at?`, `verified_refunded_amount` | Gateway attempt order ID unique; manual source has actor/reference/evidence; all paid changes idempotent |
| `payment_events` | `id`, `payment_id`, `dedup_key`, `payload_digest`, `event_summary`, `outcome`, `received_at` | Unique dedup key **where reliable**; tolerate provider missing event ID |
| `deposits` | `id`, `reservation_id`, `expected_amount`, `received_amount`, `used_amount`, `refunded_amount`, `status` | `used + refunded <= received`; one per booking initially |
| `deposit_movements` | `id`, `deposit_id`, `movement_type`, `amount`, `method?`, `reference?`, `evidence_url?`, `actor_id`, `occurred_at` | Positive movements; `COLLECTED/USED/REFUNDED`; amounts reconcile to deposit |
| `deliveries` | `id`, `reservation_id`, `fulfillment_type`, `scheduled_at?`, `actual_at?`, `recipient?`, `evidence_url?`, `status` | Supports delivery and pickup without separate courier product |
| `return_items` | `id`, `reservation_unit_id`, `returned_at`, `inspected_at?`, `condition`, `inspector_id?`, `notes?`, `evidence_url?`, `clear_for_use` | One inspection per returned unit or a history model; only cleared units reusable |
| `damages` | `id`, `return_item_id`, `description`, `estimated_cost`, `final_cost?`, `status`, `evidence_url?` | Damaged unit unavailable until repaired/cleared; amounts nonnegative |
| `expenses` | `id`, `category`, `amount`, `spent_at`, `description?`, `evidence_id?`, `created_by`, `created_at` | Append-only actual expenses with private evidence, audited creation and actor-scoped replay. See [Expenses](development/EXPENSES.md). |
| `activity_logs` | `id`, `actor_id?`, `action`, `object_type`, `object_id`, `previous_values?`, `new_values?`, `occurred_at`, `reason?` | Audit meaningful mutations and owner approvals; redact sensitive fields |

### Additional support data (proposed)

- `business_settings` or versioned pricing/service-area config: approved fees, minimum/maximum rental duration, timezone, late fees if approved, hold deadline, policy texts, published flags.
- `checkout_idempotency_keys`: unique request key and canonical body hash, associated reservation and response outcome, TTL/retention policy.
- `payment_reconciliation_cases`: overdue/mismatched payments with assigned reviewer and resolution notes, or equivalent admin read model.
- `refund_movements` / `payment_refunds`: explicit verified refund ledger; **do not rely on mutating a payment status alone** to compute partial refunds.
- `admin_sessions`: if persistent DB-backed sessions are selected.

These support records are engineering proposals; keep them within MVP only where needed to satisfy PRD acceptance tests.

## 4. Index and constraint plan

Minimum:

- Unique `products.slug`, `inventory_units.code`, `reservations.code`, and non-null `payments.provider_order_id`.
- FK indexes, `reservation_units(unit_id, reservation_id)`, `maintenance_blocks(unit_id,start_date,end_date)`, `reservations(product_id,rental_start,rental_end,status)` and `payments(reservation_id,status)`.
- Money checks `>=0`, date checks `start<end`, positive quantity with no business cap; initial seed contains two units.
- `UNIQUE(reservation_id, unit_id)` to prevent duplicate unit rows within one reservation.
- Block overlap with serialized **per-product transaction locks and fresh conflict queries** for ALL assignment/maintenance paths. A simple uniqueness constraint on unit ID **does not** enforce period safety.
- Evaluate `EXCLUDE USING gist` for directly materialized active allocation intervals as defense in depth if future schema makes it practical; per-row status and time-dependent expiry predicates complicate this, so do not rely on an unimplemented exclusion constraint.

## 5. Reservation / allocation lifecycle

**Reservation status** from PRD:

```text
AWAITING_PAYMENT -> CONFIRMED | EXPIRED | CANCELLED
CONFIRMED -> PREPARING -> READY -> ON_RENT -> RETURNED -> COMPLETED
CONFIRMED / PREPARING / READY -> CANCELLED (reason required)
```

Some operations can skip states for pickup. Those skips must be explicit business commands with audit, not arbitrary enum updates.

**Allocation:** `HELD` while unexpired, `RESERVED` after valid confirmation, `HANDED_OVER`, `RETURNED_PENDING_INSPECTION`, `CLEARED`, `RELEASED` (internal implementation phases selected in #18, not yet migrated). They are intentionally finer than reservation status so **one of two units** may return earlier. They do not bypass the reconciliation/physical eligibility gates in the decision.

**Physical safety:** when item remains out or uninspected after the scheduled end, prevent unsafe handoff in the next booking. Exact interaction between future date booking and delayed return needs an explicit domain test.

## 6. Payment and deposit computations

**Fulfillment persistence #52:** `202611090003_fulfillment.sql` adds immutable deliveries (original fulfillment identity), status/actor/reason/context events, per-reservation-unit HANDOVER movements (recipient, actual UTC time, private evidence) and digest-only original command receipts. Composite FKs enforce the same booking/delivery/event/assignment and unique HANDOVER per assignment; insert/history guards preserve actual physical evidence. Product-first commands use the shared allocator and finance gates and atomically update reservation version/physical allocation/audit/history; no inventory replacement or money movement. [FULFILLMENT.md](development/FULFILLMENT.md) defines schema, ordering, Owner-approved pickup/DP rules, unresolved operating-window gates and migration-before-startup/forward-repair requirements. Prior applied SQL and agreement snapshots are untouched.

**Per-unit returns #54:** [Unit returns](development/UNIT_RETURNS.md) defines the additive receipt, damage, review, repair and replay tables. They link to existing assignment and inspection identities. Recorded proof and reviewed amounts are immutable.

**Deposit implementation #55:** `202611090002_deposit_ledger.sql` adds one-per-booking deposits with immutable original expectation, positive append-only deposit_movements, financial damage_claims/damage_receipts, actor-scoped digest-only command receipts and internal NUMERIC deposit_totals. Product-first commands and SQL per-deposit insert locks enforce `used+refunded<=collected` and `used+damage_received<=damage_assessed`; use is a noncash liability application, not another receipt. Expected deposit never becomes actual cash. Minimal immutable return_items facts establish an all-assigned-unit inspection gate; #54 owns their physical writer and clearance, with no inspection HTTP bypass here. [DEPOSITS.md](development/DEPOSITS.md) defines exact schemas, evidence/actor/time guards, versions, statuses, accounting, recovery and tests. Prior migrations and rental totals are unchanged; populated rollback requires forward repair.

**Manual commands #43:** [MANUAL_FINANCE.md](development/MANUAL_FINANCE.md) adds
immutable nullable evidence/reason/verifier fields and `financial_command_keys`.
Existing financial views remain unchanged: only VERIFIED refund rows reduce money.
Service commands reserve PENDING+VERIFIED budget before approval/verification and
preserve exact original receipt, actors, proof and append-only events/audit.

**Final attempt #42:** [FINAL_PAYMENTS.md](development/FINAL_PAYMENTS.md) extends
`payment_initiations` with immutable nullable `balance_snapshot` and `final_deadline`.
SQL helpers compare the current exact ledger, including refund identities/states,
against that basis before dispatch/exposure/credit. Initial metadata/guards remain
compatible. New FINAL attempts/order IDs do not rewrite DP or inventory history.

**Initiation addition #39:** `202611080002_snap_initiation.sql` adds durable
initial-provider session/dispatch state and indexed diagnostic due work; existing
payment and financial totals are unchanged. A dispatch cannot reset to resend and
once-known session identity is immutable. Provider tokens remain private; source
payment attempts still start PENDING. [MIDTRANS_SNAP.md](development/MIDTRANS_SNAP.md) describes
compensation, authoritative future release and conservative rollback.

**Implemented storage #38:** [PAYMENT_PERSISTENCE.md](development/PAYMENT_PERSISTENCE.md)
defines physical payments/events/refunds, immutable receipt identity, serialized
verified refund caps and internal aggregate views. Pending funds do not count;
review funds are separately visible and excluded from rental credit until explicit
resolution. Refund states derive from the ledger without rewriting receipts.
Internal NUMERIC sums preserve large totals; no public DTO, payment verifier,
deposit ledger or reservation/allocation transition is enabled by this migration.

Payment attempt types: `DP`, `FULL`, `FINAL` (proposed identifiers; business meaning sourced in PRD). Gateway order IDs unique per attempt. Manual cash records need actor, method, reference/evidence and timestamp. Provider transitions must be monotonic and only after verified status.

Derived aggregates:

```text
net_paid_rental = SUM(verified PAID rental payment amounts)
                  - SUM(verified rental refund amounts)
outstanding_rental = MAX(0, rental_total_snapshot - net_paid_rental)
aggregate_payment_state = UNPAID | PARTIALLY_PAID | PAID | OVERPAID
held_deposit_liability = collected - used - refunded
```

`PAID_NEEDS_REVIEW` is a payment-review state and must not silently count as a `CONFIRMED` reservation allocation. Reconciliation of verified funds and reporting treatment should be audited, not hidden.

Deposit movement invariants (within transaction): positive amounts; cannot refund/use more than current collected unallocated balance; `used+refunded <= collected`. Actual physical collection differs from the configured expected deposit. Damage above deposit creates a separately tracked receivable / manual settlement (specific implementation requires an issue).

**Reconciliation #41:** [PAYMENT_RECONCILIATION.md](development/PAYMENT_RECONCILIATION.md)
documents additive `payment_reconciliation_tasks`, per-reservation identity,
finite lease/retry bounds and append-only activity history. Release rechecks all
current attempts and physical history under Product-first locking. No raw provider
payloads or credentials enter this table; down refuses populated/future history.

## 7. Migration and seed rules

**Operational query snapshot #49:** list/detail/calendar/dashboard read existing
reservations, units, maintenance, reservation/payment/activity history and exact
payment-total views in one REPEATABLE READ transaction with fresh authority checks.
No table, migration or ledger is added. Bounded keyset cursors preserve timestamp/
kind/UUID ordering; calendar uses half-open local months. Monthly aggregates filter
UTC receipt/refund instants using Jakarta calendar-month bounds and retain numeric
precision as integer strings. Deposit expectations never become collected cash.
See [query semantics](development/OPERATIONAL_QUERIES.md).

**Admin reservation history #48:** migration `202611080007_admin_reservations.sql`
adds append-only `reservation_events` (reservation/actor/action/reason/policy and
bounded before/after operative/unit state) and `reservation_command_keys`
(actor/key/request digests, reservation FK and immutable command result). Keys
are actor-scoped across command types. Neither table is another money ledger or
a mutable pricing/policy snapshot. Original agreement immutability and deferred
unit cardinality/terminal-state checks stay in force. Date/status/assignment,
history, keys and redacted activity audit share one Product-locked transaction.
Down refuses populated history or unknown later tables; use forward repair. See
[Admin reservations](development/ADMIN_RESERVATIONS.md).

- All schema changes via versioned migrations committed with code and covered by integration tests.
- Seed product slug `standing-rotary-premium` and two unit codes; do **not** publish an arbitrary price or fabricated specifications.
- Use local dev-only admin account bootstrap with secure secret configuration, never hardcoded production credentials.
- Seed policies and service regions as unapproved/inactive until owner supplies final values.

## 8. Foundation choices and remaining physical-schema decisions

- ORM/query builder and migration framework: resolved by #16 as pg/SQL and node-pg-migrate, with no ORM.
- Whether `DATE` range checks are enforced with PostgreSQL date range type plus guard queries.
- Table names/field types for individual unit handoff vs reservation-level fulfillment.
- Concurrency proof strategy (transaction locks and cross-process tests).
- Pricing snapshot/version and refund/session semantics: selected in decision §§4–5; domain issues finalize their physical fields/indexes and add migrations.
- Exact retention/PII access model, storage service and refund ledger.

### Implemented database foundation (issue #16)

The physical foundation now uses PostgreSQL (verified against 17.9), pinned `pg` and pinned `node-pg-migrate` with SQL migrations. ORM selection is resolved as **no ORM for this foundation**; the domain entity model above remains proposed and is not migrated yet. Application tables will live in schema `lumora`, while migration history is explicitly `public.schema_migrations`.

`npm run db:migrate --workspace be` applies reviewed files from `be/migrations/` transactionally with migration-order/advisory-lock checks. The initial migration creates only the application schema. The existing database must be provisioned separately; neither the app nor the migration command creates an arbitrary database. Applied files are immutable; failed/unapplied migrations may be corrected and retried, while deployed fixes require a new forward migration. Tests verify rollback/replay and transaction failure recovery. The initial down has no CASCADE and refuses to erase a schema containing domain data; routine scripts expose up only. Production backup/restore verification is still #67.

**Migration automation (#78):** `npm run dev --workspace be` runs a development-only predev hook that validates startup/auth/DB configuration and applies pending SQL before opening any listener. It runs once per npm invocation; watch restarts do not migrate, so restart the npm workflow after adding SQL. Direct server entrypoints/imports and unit tests have no automatic migration side effects. A failure exits nonzero rather than continuing to watch/listen.

`npm run build --workspace be` also builds `be/dist-migrations/` (compiled runner/CLI/config plus SQL); `npm run db:migrate:release --workspace be` runs that artifact without tsx/TypeScript. The pinned migrator is a production dependency, with its existing glob/minimatch moderate audit findings now included in production installs (README records the tradeoff). The HTTP app does not import it. Missing/empty SQL is an error. Ship the complete artifact with matching workspace manifests/lockfile and production dependencies; never deploy a failed build or mixed app/SQL revisions. The release job supplies the migrator-role DATABASE_URL, runs once before rollout, and must succeed before normal instances use a separate runtime-role connection. Runtime startup does no DDL and refuses missing implemented auth schema. It does not automatically apply arbitrary future pending SQL. Provision schema/object privileges/default grants separately so runtime does not own or alter schema/history. README provides exact commands; actual deployment integration remains #67.

The existing migration lock is explicitly fail-fast (`advisoryLockMode: fail`); concurrent runners cannot both apply the same migration. The competing runner exits immediately and must retry after the active release finishes. Connection timeout remains 2 seconds, statement timeout 30 seconds and query timeout 35 seconds, with release-job overall deadlines supplied by deployment. All pending migration SQL is transactional; the history table may exist empty after a failed first run, but failed SQL/history entries are rolled back. Library SQL/driver logs are suppressed; entrypoints emit safe status/guidance only. Forward-compatible expand/contract migrations are required during rolling deployments; no automatic down/reset accompanies a code rollback. DB-backed tests exercise npm startup/watch, lock contention/concurrent runners, failure rollback/redaction, manual retry, production-only artifact installation and read-only production startup.

Pool-scoped scalar type parsers return DATE, BIGINT and TIMESTAMPTZ as text, with sessions configured for UTC/ISO. This preserves `YYYY-MM-DD`, integer rupiah beyond JavaScript's safe integer range and timestamp microseconds. Do not globally change pg parsers or convert money to floating point. Current raw timestamp strings are PostgreSQL's UTC textual format; the #18 baseline selects explicit ISO timestamp/integer-string money DTO conversion for future business APIs. Array/domain/custom type handling must be reviewed when introduced.

The integration harness requires an explicit test-admin URI, creates unique `lumora_test_<uuid>` databases, and cleans up only databases it created. It does not reset an existing application or admin database. Real PostgreSQL tests prove separate sessions, precision, transaction rollback, safe migration failure/retry and DB-backed readiness. No allocation, payment, auth, financial ledger or production seed functionality is claimed.

### Selected domain contract boundaries (issue #18)

[Decision §§2–7](development/decisions/0018-mvp-contracts.md) supersede optional/proposed labels above for common scalar encoding, opaque Admin/booking sessions, the six internal allocation phases, immutable versioned pricing/policy snapshots, verified refund ledger and deterministic lock order. No migrations for these records are created by this documentation decision. Concrete entity fields and constraints remain the responsibility of #19/#23/#28/#38 and their dependent issues.

Actual money stays BIGINT; business JSON uses canonical integer strings. The pg parser's raw UTC timestamp text is normalized explicitly to ISO-8601 with preserved fractional precision at the API boundary. Never store a derived outstanding balance as the immutable snapshot or collapse verified refunds/deposit movements into a reservation status. Unknown owner scheduling/expiry/transition policy remains blocked as listed in decision §7 and #12.

## 9. Test-to-schema traceability

### Inventory commands (#31)

Additive `202611060001_inventory_commands.sql` preserves existing physical identities and adds unit version/updated_at, append-only `inventory_events` (same-product unit/maintenance FKs, private before/after/reason/actor evidence) and `inventory_command_keys` (digest-only scope/request plus original result). Maintenance identity/period/creation evidence is immutable; only versioned ACTIVE→CANCELLED is allowed. Command state/event/audit/replay result commit together under the shared Product transaction. No raw key, AVAILABLE flag, financial ledger, repair completion or commercial policy is added. [INVENTORY.md](development/INVENTORY.md) records safe migration/recovery, constraints, UTC precision and tests.

`202611090001_inventory_photos.sql` adds append-only `inventory_photos` with unit/evidence/actor FKs, unique evidence identity, bounded caption/reason and UTC creation time. A trigger requires unarchived EVIDENCE at attachment and rejects UPDATE/DELETE; existing media immutability preserves kind/originals and later archive retains references. The photo command enters the shared Product-first session/actor/unit/media boundary and atomically bumps unit version, writes the relation/audit and persists its replay receipt in existing inventory command keys. No inventory condition, inspection, payment or allocation changes. Empty down/up is supported; populated/later-domain rollback requires forward repair. [INVENTORY_UI.md](development/INVENTORY_UI.md) documents schema/startup/rollout and test evidence.

### Implemented reservation persistence (#28)

**Checkout engine #32:** [CHECKOUT.md](development/CHECKOUT.md) now writes the existing schema atomically under Product serialization: digest-only `guest_checkout_v1` idempotency reference, customer initial lookup/insert without guest profile overwrite, immutable contact/pricing/policy agreement, concrete units and redacted audit. One captured database instant sets creation/deadline exactly 30 minutes apart. Replay reads immutable snapshot dates/quantity/money even after current dates/status change; it never renews/reallocates. No new SQL, customer login, booking session, provider attempt or financial ledger is introduced, and production creation remains gated pending #39/#12.

**Availability read #30:** [AVAILABILITY.md](development/AVAILABILITY.md) reads approved duration/publication plus shared eligibility under Product serialization and exposes only provisional counts. No schema change, booking/session/idempotency write, per-customer hold or automatic expiry cleanup occurs. Startup requires the #28 tables; missing policy or database failure never becomes a false zero-stock result.

**Shared allocator #29:** [ALLOCATION.md](development/ALLOCATION.md) implements Product-first READ COMMITTED transactions over this schema, fresh overlap/maintenance/physical eligibility queries, deterministic concrete assignment and atomic rollback. All future inventory writers must enter that boundary; direct SQL constraints alone still do not prevent cross-booking overlap. No SQL migration or production scheduling default is added. Real cross-connection tests prove last-unit and maintenance contention; production scheduling remains gated by #12.

Additive `202611050001_reservation_persistence.sql` creates five empty domain tables, same-product FKs, indexed half-open DATE periods, independent allocation/inspection phases, immutable pricing/policy/contact snapshots and checkout key/request digests. Generated BIGINT money columns preserve exact agreement aggregates. Deferred triggers serialize per-reservation cardinality checks, requiring exactly quantity unit rows and atomic terminal release. Physical history and idempotency results are protected from rewriting. This does not implement overlap safety: product-first locking and fresh eligibility queries remain #29. Package persistence/version extensions remain #91; no invented package columns or production seed are added. See [RESERVATION_PERSISTENCE.md](development/RESERVATION_PERSISTENCE.md) for the physical/writer contract, conservative down/forward recovery and real PostgreSQL tests.

### Implemented package offers (#91)

`rental_packages` links offers to the existing Product and stores the versioned
draft/published pointers and archive state. `rental_package_revisions` freezes
the name, bundle, purpose and exact-duration rates. Duration and integer
rupiah arrays are aligned by position (PostgreSQL `integer[]` and `bigint[]`).
`rental_package_approvals` records immutable approval; composite references
keep each pointer scoped to its package. Archive drops the published pointer
and retains history. Owner commands and package checkout hold the same Product
lock as business configuration updates. Migration #140 adds nullable
`package_id` and `package_revision_id` to reservations and accepts pricing
snapshot versions 1 and 2. Product-scoped and approval FKs bind a v2 snapshot
to its package history. The insert trigger matches frozen package content to
the published revision. Existing immutable agreement checks keep the original
JSON and ID consistency checks keep the references aligned.
See the [package and quote contract](development/RENTAL_PACKAGES.md).

### Implemented catalog and physical identities (#23)

**Business configuration extension (#25):** `202611040006_business_config.sql` adds `business_config_state` (version/current draft/approved pointers), `business_config_revisions` (purpose, duration, BIGINT deposit, DP percentage, fulfillment, terms, sealing, actor/time), `business_config_rates` and `business_config_regions` (BIGINT money), immutable `business_config_approvals` and `quote_adjustment_authorizations` (signed BIGINT amount, reason, exact JSONB snapshot and actor). Composite FKs keep state pointers and approvals within the product. Revisions allow only a one-way seal with unchanged fields; child insertion locks the parent and is rejected after sealing; child changes/deletion, approvals and adjustment-authorizations are immutable. Draft pointer moves only after sealing; approval requires sealing. This preserves old versions/FK references and saved snapshots through later price edits. Initial state contains no commercial data. Product-first locks, version/live Owner/session checks and transactional audit govern commands. Down requires untouched foundation; actual reservation snapshots/FKs remain #28/#32. [BUSINESS_CONFIG.md](development/BUSINESS_CONFIG.md) defines the schema/quote/readiness boundary, including synthetic-production isolation.

**Media extension (#24):** Additive `202611040005_media.sql` creates `media_objects` (immutable PRODUCT/EVIDENCE identity, original/verified MIME/SHA-256, preview/dimensions, creator/time and versioned publication/archive state) and append-only `media_approvals` (object, alt, Owner/time). Originals/previews each have a 5 MiB constraint. Triggers prevent deletion, original/scope/identity mutation and approval rewriting. Published state requires PRODUCT, not archived, nonempty alt and a composite FK to an approval for that same object. Upload/approval/replacement/withdraw/archive audits commit with mutations under product-first locking, fresh actor/session checks and version guards. Archive preserves originals/FK references. Empty down/up is supported; stored media, auth/application activity or later-domain tables block down. [MEDIA.md](development/MEDIA.md) covers access/retention/future attachment FKs; no operational tables are introduced here.

Migration `202611160001_expand_inventory.sql` preserves the original inventory identities and allocates new codes from `lumora.inventory_unit_number_seq`, beginning at `ROTARY-003`. New units start inactive and unassessed. The runtime role needs sequence `USAGE`. Reservation quantities are positive INTEGER values. Existing allocation cardinality and serialization still apply.

Migration `202611040004_catalog.sql` adds `products`, append-only `product_content_revisions`, append-only `product_publications` and `inventory_units`. It seeds exactly one immutable product identity/slug and `ROTARY-001`/`ROTARY-002` with stable UUIDs. No commercial defaults, photos or specifications are seeded. The product starts with no draft/published revision; both units start inactive with `condition = NULL` (not yet assessed). This is an unknown value, not an added business-condition enum or a claim of serviceability. Active units require a known GOOD/MINOR_DAMAGE/DAMAGED value at DB level; allocation/inspection safety still requires the future shared services, not merely that flag.

The singleton/slug constraints prevent additional MVP products; unique, allowlisted unit codes cap the initial two identities. Identity update/delete triggers prevent repurposing products/units. Future reservation/allocation FKs can reference these stable UUIDs. No inventory mutation route is added: condition/activation/maintenance commands belong to #31 and must use the shared allocation protocol.

Every accepted content edit appends a new bounded JSONB revision with actor/time and points the product draft to it. Explicit Owner approval inserts immutable publication evidence (actor/time/revision) before the published pointer changes. Composite FKs keep draft/publication references within the product and prevent pointing public state to a revision without approval. Triggers reject revision/approval UPDATE/DELETE. Old content remains intact across later edits, publication and withdrawal, ready for historical snapshot references; actual reservation/pricing snapshots remain in their owning issues. Revision content is descriptive name/description/ordered specifications, not price/policy authority.

Catalog service owns field/state/version validation; repository encapsulates data access and atomic operations. Mutations/read-editor snapshots lock the product first, then the current actor row. A fresh session query after the actor lock observes revocations committed while waiting; no provider call occurs under locks. All mutations increment product version and insert redacted actor/target audit transactionally. Concurrent stale commands get 409; failed audit rolls back revisions, approvals and pointers. Public reads use one join through approved publication, project only safe content and never infer date availability/bookability from units.

Down is permitted only for untouched seed, no auth/application activity, no content/approvals/condition changes and no later-domain tables. It drops only catalog-owned objects, without CASCADE; populated installations require forward repair. Tests cover empty down/up, immutable identities/history, failed and concurrent commands, authorization/CSRF, actor-lock revocation, publication privacy and audit rollback. The migration is backward-compatible with the previous auth-only binary; new startup requires catalog schema and still never performs DDL itself.

### Implemented user access (#20)

Migration `202611040003_user_access.sql` adds positive integer `users.version` (existing users start at 1) and nullable bounded-object `activity_logs.access_change`. Only role/active states and email/password-change booleans are recorded there, never email/password/token values. Existing auth tables/data remain intact; populated-state down is refused. No seed credentials are added.

Access writers use the existing first-owner advisory transaction lock `190019` before actor/target row locks. The actor's active OWNER session is rechecked after serialization, the target version must match, and the last active Owner cannot be deactivated/demoted. Successful edits increment version, revoke all target sessions and insert actor/target/redacted audit in one transaction; audit failure rolls back the write. Login locks the target user and rechecks its password/active state, so racing edits cannot restore old credentials. Existing sessions reload live state; revocation also prevents reuse after reactivation. Operator recovery uses the same lock, targets an existing OWNER only, reactivates/replaces its password and records an actor-free operator-recovery event. Repository-local direct SQL is an operator privilege, not an application authorization path.

Database-backed tests cover duplicate normalized email, safe pagination/DTOs, role/CSRF denial, stale versions/actors, session invalidation, concurrent last-Owner protection, audit-failure rollback and the recovery CLI.

### Implemented auth persistence (issue #19)

**Booking access addition (#33):** Migration
`202611070001_booking_access.sql` adds `booking_sessions` (SHA-256 cookie digest,
reservation FK, independent CSRF, finite creation/expiry, optional revocation)
and `booking_lookup_limits` (HMAC bucket, fixed-window start, saturating count).
An exact 15-minute lifetime and immutable token/scope/CSRF/timestamps are enforced;
revocation cannot be undone. Lookup/rotation and logout commit with redacted
audits. Source/code quota upserts serialize across instances without storing raw
identifiers. Existing agreements, physical allocations and Admin auth are
preserved. Down refuses populated access/auth/reservation state or unknown future
tables. Cleanup/retention remains an operational decision; use forward repair
after real use. See [BOOKING_ACCESS.md](development/BOOKING_ACCESS.md).

Migration `202611040002_admin_auth.sql` adds `lumora.users`, `admin_sessions`, `login_rate_limits` and `activity_logs`. Users have normalized unique email, Argon2id password hash, constrained ADMIN/OWNER role and active flag. Sessions store only a unique SHA-256 digest of the 32-random-byte cookie, an independent CSRF token, user FK, absolute eight-hour expiry and revocation. Active user/role and expiry are checked on every authenticated request; the CSRF token is never an independent authentication credential.

The repository serializes successful session creation/rotation with a user row lock, rechecks active/password state after hashing, revokes the prior browser token and inserts the audit in one transaction. Logout revocation/audit is also transactional. First-owner bootstrap uses a transaction advisory lock and refuses a nonempty user store, so concurrent invocations cannot initialize two owners. It has no credential overwrite path.

Login-quota counters use atomic upserts and one statement timestamp per fixed 15-minute window. Keys are HMAC digests of normalized account/socket-source identity; counts saturate at limit+1 and a blocked IP cannot create more account buckets. There is no per-process bypass. Audits store actor/time/action/target only for auth events; no password, email/IP, session cookie or CSRF values are recorded. Cleanup/retention remains a separate explicit launch decision. No booking-session or other domain table is added here. Down migration refuses nonempty auth state or later-domain tables, and never uses CASCADE.

- AC-01–04 → inventory units, maintenance blocks, reservation units, transactional locks.
- AC-05–08 → payment attempts, event dedup, idempotency, verified refund records, audit.
- AC-09 → per-unit return items, damages and deposit movements.
- AC-10 → access control, normalized phone lookup and activity log.

### Daily package revisions (#166)

A non-null `rental_package_revisions.description` identifies a daily-rate revision. It has no item rows and uses a single day-1 tariff once complete. The checkout snapshot keeps the approved description and is checked against the approved revision on insert. Existing revisions and snapshots are immutable.

### Visual placements (#168)

Product remains the inventory pool, commercial configuration and reservation
identity. The immutable binary stays in `media_objects`. `media_placements`
relates it to a package, website hero or gallery with independent order, alt,
visibility and optional package cover. `website_content` stores homepage copy.
A placement can be removed without altering the media or another placement.
