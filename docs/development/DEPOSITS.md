# Manual deposit ledger and damage settlement (#55)

PRD DEP-01–03 and AC-09 own behavior: expected deposit is not cash; collection is
manual before handoff; use/refund follows inspection; all movements are positive;
held deposit is a liability, separate from rental money. This slice adds Express
commands and persistence only. #52 owns handoff, #54 physical inspection/repair,
#56 settlement UI and #63 cash reports. No Midtrans call or automatic transfer,
inspection clearance, refund, booking confirmation or inventory allocation occurs.

## API

All routes are under `/api/admin/reservations/:id/deposits`, require an active
Admin/Owner session and return the usual private/no-store envelope. POST requires
JSON, exact same-origin CSRF and a UUID `Idempotency-Key`. IDs are UUIDs, money is
canonical integer-rupiah strings (each positive movement ≤BIGINT max), and all
instants are valid UTC `Z` timestamps with up to six fractional digits.

| Method/path             | Input/result                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET base path           | `kind=movements` (default) or `damage-receipts`; `page=1` and `page_size=20` (max 100), max page 1,000,000. Returns `{ledger,assessment,history:{kind,page,page_size,has_more,items}}`. Unknown/duplicate query fields and leading-zero pages are rejected.                                                      |
| POST `/collect`         | `{ledger_version,amount,method,reference,evidence_id,occurred_at,reason,confirmed_received:true}`. Records actual manual deposit cash; expected amount does not cap or supply the receipt.                                                                                                                       |
| POST `/settle`          | `{ledger_version,damage_amount,assessment_reference,policy_reference,assessment_evidence_id,confirmed_assessment:true,reason,used?,refunded?,confirmed_refunded?}`. Freezes the explicitly agreed final financial damage assessment after all units are inspected, and optionally records use/refund atomically. |
| POST `/damage-receipts` | Same receipt shape as `/collect`, but records actual separate damage money against the assessed outstanding; never adds deposit or rental credit.                                                                                                                                                                |

`used` is `{amount,reference,evidence_id,occurred_at}`: an internal application of
previously received deposit, not new cash, so it has no payment method. `refunded`
also requires `method` and the outer `confirmed_refunded:true` attestation of an
actual manual cash outflow. No movement uses zero/negative amounts. A zero damage
assessment is valid; omitting both movements is allowed only when initially
recording the assessment, including bookings with no collected deposit. It does
not manufacture a receipt or refund.

Reasons are trimmed 1–500 characters, method 1–40, references 1–200, policy
reference 1–500. Control characters/malformed Unicode and unknown fields are
rejected. Each new evidence reference must identify unarchived private EVIDENCE
from #24; PRODUCT photos, arbitrary URLs and missing evidence are invalid.
Proof times cannot be in the future. Use/refund/damage receipt times cannot precede
the last required inspection. Historical records remain readable and replayable
after evidence archive; a subsequent partial settlement may retain the existing
archived assessment reference, but new movement evidence must still be eligible.

The final assessment is a recorded financial agreement/attestation with operator,
policy reference, evidence and reason, not an estimated repair tariff or an
automatic cost derived from a condition. Repeated partial settlements must retain
its amount/reference/policy/evidence; it cannot be silently amended or overwritten.
Physical descriptions/estimates/repair closure belong to #54 and must remain
consistent with this immutable financial basis. No unapproved damage prices or
policy defaults are introduced.

## Ledger and exact accounting

Before any command, GET returns `id:null`, `version:0`, original `expected_amount`,
actual collected/used/refunded/held as `"0"`, and status NOT_COLLECTED. There is no
write-on-read. The first command creates the one-per-booking identity; commands
require the viewed `ledger_version` (integer 0–2147483646) and increment it once.
This version is independent of reservation/inventory versions.

`ledger` contains reservation_id, currency IDR, id/version/expected_amount,
collected/used/refunded/held, status, inspection_complete, claim_id,
damage_assessed, damage_received, damage_outstanding and excess_damage. Damage
assessment/outstanding/excess are null before assessment, not invented zeroes.
Movements and assessment expose immutable operator/proof/reason/time metadata;
history never includes customer contacts, session secrets or provider capabilities.

```text
held_deposit_liability = collected - used - refunded
damage_outstanding = damage_assessed - used - damage_received
excess_damage = max(0, damage_assessed - collected)
```

`excess_damage` identifies the portion beyond actual collection; the outstanding
also includes any assessed amount not yet covered by an explicit use movement.
Neither is a rental outstanding. `used` converts existing liability to coverage
of damage; it is not another incoming transfer. Direct damage money and use share
one damage cap. A direct damage receipt cannot reuse the deposit collection's
same incoming reference or evidence. Within each booking/cash direction, duplicate
receipt/reference/evidence cannot be credited again under another key.

Internal NUMERIC aggregates preserve totals above BIGINT/JS-safe range without
rounding. Every individual movement remains BIGINT. Derived states: no collection
NOT_COLLECTED; positive held balance HELD; fully returned with zero use REFUNDED;
entire collection used FULLY_USED; otherwise exhausted collection PARTIALLY_USED.
Always display the amounts: state alone cannot describe partial movements.
Existing rental payment/refund views are unchanged. Reporting must count deposit
collection/refund as liability cash flows, damage cash separately, and use as a
noncash transfer; never sum use as fresh cash on top of collection.

## Gates, transactions and retry

Collection is permitted only in AWAITING_PAYMENT/CONFIRMED/PREPARING/READY with no
recorded handoff on any assigned unit, and never after financial assessment.
Actual receipt does not confirm/extend/reallocate a hold or reconcile a provider.
Terminal/handed-over collection is rejected. Existing cancellation/expiry does
not refund a collected deposit or erase liability.

Settlement and damage receipts require all `quantity` assigned units to have an
actual handoff, return and matching sealed per-unit inspection. A returned but
uninspected second unit blocks the entire booking settlement. Damaged inspection
can support financial settlement without making that unit serviceable. Clearing
for later handoff remains entirely in the allocator/inspection domain.

Commands enter the shared Product-first transaction, recheck live user/session,
CSRF context and role after waiting, then lock reservation, physical units,
reservation-unit rows and deposit deterministically. Same-actor key/request replay
precedes current version/lifecycle/evidence checks, but never precedes current
authorization. Changed payload/action/booking under a key is a conflict. Keys are
stored as digests with bounded immutable original result; raw keys/bodies are not
logged. HTTP `meta.request_id` is new per request; domain result is the original
receipt, not current financial state. Consumers must GET current data afterward.
There is no automatic POST replay or provider call in a DB transaction.

Deposit use plus refund cannot exceed collected; deposit use plus damage cash
cannot exceed assessed damage. SQL guards serialize inserts on the deposit as
defense against a second writer without optimistic versions. Relation, movement,
assessment, version, audit and key/result commit together or all roll back.
An unknown network outcome requires explicit identical key/body retry; a new key
must not be generated merely because a response was lost.

Stable failures include `400 INVALID_REQUEST`, `INVALID_EVIDENCE`,
`INVALID_IDEMPOTENCY_KEY`; `401 AUTHENTICATION_REQUIRED`; `403 ACCESS_DENIED` or
CSRF errors; `404 NOT_FOUND`; and `409 DEPOSIT_VERSION_CONFLICT`,
`DEPOSIT_COLLECTION_CLOSED`, `INSPECTION_REQUIRED`, `DAMAGE_ASSESSMENT_REQUIRED`,
`DAMAGE_ASSESSMENT_CONFLICT`, `DEPOSIT_BUDGET_EXCEEDED`, `DAMAGE_BUDGET_EXCEEDED`,
`DEPOSIT_MOVEMENT_ALREADY_RECORDED`, `INVALID_STATUS_TRANSITION` and
`IDEMPOTENCY_KEY_REUSED`.

## Inspection integration and migration

Additive `202611090002_deposit_ledger.sql` creates deposits, positive immutable
deposit_movements, immutable damage_claims/damage_receipts/command keys and the
internal deposit_totals view. Original expected amount must match the immutable
reservation agreement. Unit/media/user FKs and insert/history guards preserve
identities, financial caps, evidence and timestamps. No business seed or previous
applied SQL is modified. Startup requires this schema and performs no DDL; deploy
the reviewed migration first. Empty-foundation down/up is supported; populated
or later-domain rollback refuses and requires forward repair, never reset/CASCADE.

`return_items` is the minimal sealed inspection-fact contract required to avoid
inventing clearance before #54 exists: unique reservation_unit_id, actual
returned_at, inspected_at, inspector_id, condition, notes, evidence_id and created_at.
Insertion requires the existing reservation-unit's actual matching return/handoff,
RETURNED_PENDING_INSPECTION or CLEARED, an active Admin/Owner inspector, eligible
private evidence and nonfuture ordered times. Facts reject UPDATE/DELETE. They
do not change unit condition, allocation, inspection_cleared_at or repair state.
#54 must write these facts atomically with its physical workflow under the same
Product locking boundary; no HTTP writer or production fixture bypass is exposed
by #55. Until that writer is merged, collection can run but real settlement fails
closed without inspection facts. Tests use explicit synthetic trusted SQL only.

**OPEN DECISION #12:** unhanded cancelled bookings have no return inspection;
their deposit refund exception/cancellation policy is not guessed here, so this
settlement route remains blocked. Damage/cancellation policies and launch approval
remain owner decisions. Financial correction/reopened-assessment commands are not
invented; original evidence must never be edited manually to bypass a gate.

Existing operational list/detail projections stay expected-only for compatibility.
Their `available:false` now uses `DEPOSIT_LEDGER_SEPARATE_ENDPOINT`, with actual
amounts still null; the frontend decoder also accepts its historical reason.
The dedicated authenticated endpoint above provides real ledger data; #56 owns
its UI consumption. Guest/rental reads and privacy contracts remain unchanged.

## Verification

```powershell
npm run check
# Disposable PostgreSQL TEST_DATABASE_ADMIN_URL only:
npm run test:db --workspace be
npm run test:contracts --workspace fe
npm run smoke --workspace be
npm run smoke --workspace fe
```

Unit validation and real HTTP/PG cases cover precise receipts, expected versus
actual, mandatory evidence/attestation, role/CSRF/session revocation, atomic
quantity-two inspection gating, damaged-but-uncleared stock, concurrent HTTP/direct
SQL caps, partial settlement, refunds, direct damage cash, duplicate/replayed
requests, immutable history, invalid-proof/audit rollback, pagination and migration
failure/down/up/refusal. Synthetic proof/terms never approve business policy.
CI evidence and actual counts are recorded in the implementation PR; whole unit
lifecycle/deposit acceptance remains #58 after #52/#54/#56 merge.
