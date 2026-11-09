# Safe inventory commands (#31)

Express adds private inventory/history reads and explicit condition/maintenance
commands. Admin and Owner are both authorized; anonymous requests are 401.
The existing Admin middleware enforces secure-session authentication, exact
Origin/Referer, CSRF and JSON for POST. Services recheck active user role and
unrevoked/unexpired session after the shared Product lock and actor lock, including
replays. No Owner bypass, inventory CRUD, extra physical units or frontend
workspace is introduced. The [Admin workspace #51](INVENTORY_UI.md) consumes these commands and adds summary/private-photo support; repair closure is #54.

## HTTP contract

All responses use the common envelope and `Cache-Control: private, no-store`.

| Method/path                                                           | Input/result                                                                                                                                                                                        |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/api/admin/inventory`                                            | `page` (default 1), `page_size` (20, max 100); `data.items` contains the two units in code order with id/code/condition/is_active/version/updated_at. `meta.pagination` gives page/page_size/total. |
| GET `/api/admin/inventory/:unitId/history`                            | Same pagination plus `kind=changes` (default), `maintenance`, or `allocations`; stable creation-time/ID descending order.                                                                           |
| POST `/api/admin/inventory/:unitId/condition`                         | `{version,condition,is_active,reason}`; returns `{unit}`. Version refers to the unit.                                                                                                               |
| POST `/api/admin/inventory/:unitId/maintenance`                       | `{version,start_date,end_date,reason}`; returns `{unit,maintenance}`. Version refers to the unit; dates are half-open local DATEs.                                                                  |
| POST `/api/admin/inventory/:unitId/maintenance/:maintenanceId/cancel` | `{version,reason}`; version refers to the maintenance block. Returns `{unit,maintenance}` with CANCELLED evidence; unit version also advances.                                                      |

Unknown body/query fields, malformed UUIDs, invalid scalar types and missing
reasons are 400 INVALID_REQUEST. Reasons trim outer whitespace and are bounded
1–500 characters, rejecting NUL/malformed Unicode. Versions are positive integers
below 2147483647. History kinds are allowlisted; page is bounded 1–1000000 and
page_size 1–100, rejecting duplicates/leading zeros. Invalid/non-increasing
maintenance dates use 400 INVALID_RENTAL_PERIOD and the existing 1000–9999 date
contract. No rental tariff/duration or operational hours are inferred for repair
scheduling. Unknown same-product unit/block is 404 NOT_FOUND.

Every POST requires a high-entropy opaque `Idempotency-Key` of 32–128 URL-safe
alphanumeric/underscore/hyphen characters (e.g. a fresh UUID or CSPRNG hex value).
Keys are scoped to authenticated actor plus command action; a key cannot silently
target another unit/block. SHA-256 key/request digests and the original result
snapshot commit with the mutation/event/audit. Same normalized request replays
that result before version checks; changed payload gives 409
IDEMPOTENCY_KEY_REUSED. Replay does not imply the original block is still ACTIVE;
read current history for later changes. Failed commands leave no key and can be
retried with corrected state. No raw keys or request bodies enter logs, and no
retention/automatic key recycling policy is invented.

## Safety and lifecycle

All commands/read snapshots enter #29's Product-first READ COMMITTED boundary.
After current actor/session checks, command replay is checked before unit locks;
units/maintenance are locked deterministically. Conflict/state is re-read under
serialization. Commands perform no external calls and do not auto-retry arbitrary
callbacks. Future callers retain the common lock order and idempotent retry rules.

Condition is GOOD, MINOR_DAMAGE or DAMAGED; initial unknown remains null until
explicit assessment. Activation requires GOOD and does not establish date
availability. A live allocation or unresolved physical handoff/return/inspection
blocks condition/active changes with 409 INVENTORY_NOT_AVAILABLE. CLEARED history
still blocks while its booked period is future/current; an old cleared unit can
be changed independently of another uninspected unit. Unreconciled held inventory
is never silently freed from a deadline alone.

No-op changes are 409 INVALID_STATUS_TRANSITION. Improving DAMAGED to another
condition or MINOR_DAMAGE to GOOD is 409 REPAIR_WORKFLOW_REQUIRED: condition updates
cannot substitute for #54 repair/inspection closure. Unknown-to-known initial
assessment and deterioration without conflicting allocations are allowed with
reason/audit. Unsafe activation or invalid lifecycle commands are 409
INVALID_STATUS_TRANSITION. Stale unit/block version is 409
INVENTORY_VERSION_CONFLICT.

Maintenance creation uses the same `assertMaintenance` as booking allocation,
rejecting date collisions, overlapping ACTIVE maintenance and unresolved physical
history with 409 INVENTORY_NOT_AVAILABLE. It can schedule an unallocated damaged
unit for repair. Without reviewed scheduling, current bootstrap fails creation
closed with 503 BUSINESS_CONFIGURATION_REQUIRED (#12); tests explicitly inject
synthetic scheduling. No production default or fixture switch is added.

Cancellation withdraws a scheduled block with a recorded reason; it is not repair
completion. It preserves original dates/reason/actor, records cancellation time,
advances versions and appends history/audit. It never changes condition, activation,
reservation allocation, inspection clearance, deposits or payments. Such commands
cannot make a damaged/uninspected unit rentable by cancelling maintenance. Actual
repair evidence/completion remains #54. Arbitrary editing/deleting/reopening of
maintenance history is forbidden.

## Persistence, privacy and rollout

Additive `202611060001_inventory_commands.sql` adds version/updated_at to existing
physical units and creates `inventory_events` and `inventory_command_keys`.
Existing identities/conditions/activation and maintenance data are preserved;
there are no commercial seeds. Events store immutable before/after evidence and
bounded private reason/actor. Activity logs hold only action/target references.
Events and keys reject UPDATE/DELETE; maintenance has an immutable identity/period
and one-way versioned cancellation guard. Unit versions also advance when its
maintenance changes, so later condition commands cannot use stale snapshots.

History projects no customer phone/name, payment or session secrets. Allocation
history contains persisted reservation/unit phase/date references only; broader
calendar/customer access remains its own issue. Instants normalize raw UTC text to
ISO-8601 without JS Date rounding, preserving fractional precision. New schema
checks run at startup; normal production startup still performs no DDL.

Apply reviewed migration before rollout; development predev/manual commands and
the compiled production migration artifact remain unchanged. Down removes only
this migration's objects and refuses populated/authenticated/modified or later
domain state; populated installs require forward repair, never reset/CASCADE.
Prior applied SQL is unchanged. Earlier #28 replay tests now pin their own
migration set rather than assuming the latest migration is always #28.

`npm run test:db --workspace be` includes nine new integration cases covering
migration failure/down/up/replay, role/session/CSRF/validation, idempotent replay,
immutable history, condition/maintenance/repair guards, per-unit inspection,
real booking/maintenance/deactivation and stale-version races, rollback on audit
failure, safe retry, auth revocation while waiting and private paginated history.
Also run `npm run check` and `npm run smoke --workspace be`.
