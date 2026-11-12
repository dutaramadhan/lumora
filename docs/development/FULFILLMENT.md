# Preparation, delivery/pickup and unit handover (#52)

PRD FR-08/BR-04/DEP-01 own behavior. Express `operations/fulfillment` adds explicit
commands and private reads for the existing allocated units. This does not add
inventory selection, returns/inspection (#54), settlement UI (#56), a courier
integration or a second backend. See the [delivery and pickup workspace](FULFILLMENT_UI.md) for the Admin workflow in #53.

## Owner decisions — 9 November 2026

The Owner explicitly confirmed during #52 implementation:

- PICKUP may go directly from CONFIRMED or PREPARING to ON_RENT, skipping the
  remaining PREPARING/READY statuses. READY remains a valid pickup origin.
- Verified net rental payment at least the agreement's **DP snapshot** is enough
  for handover; full rental payment is not required. Remaining rental balance is
  still outstanding and never rewritten as paid.

Both choices are recorded as `OWNER-2026-11-09-HANDOVER` in handover audit context.
They do not waive actual deposit or physical safety. An Owner unpaid-confirmation
override alone is not permission to hand over with no verified DP. DELIVERY keeps
CONFIRMED → PREPARING → READY → ON_RENT; no implicit skipped delivery statuses.
These resolve only this subset of #12, not operation hours, buffers or launch.

## HTTP contracts

All `/api/admin/*` routes require a live Admin/Owner cookie and private no-store
responses. POST requires JSON, same-origin CSRF and UUID `Idempotency-Key`.
Unknown fields, duplicate query scalars, invalid UUIDs/versions/dates/instants,
malformed Unicode/control text and oversized input are rejected.

| Route                                         | Input/result                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/api/admin/deliveries`                   | Optional `method=PICKUP/DELIVERY`, operative `status`, paired half-open local `start/end`, `page` (1, max 1,000,000), `page_size` (20, max 100). Returns `{items,pagination:{page,page_size,has_more},is_availability:false}`. No date filter means all operative history. AWAITING_PAYMENT/EXPIRED are omitted; cancellation/completion remain traceable.  |
| GET `/api/admin/reservations/:id/fulfillment` | `page/page_size` paginate event history. Returns current reservation, immutable customer name/WhatsApp, fulfillment address/appointment, nullable delivery identity, assigned-unit condition/physical timestamps, immutable actual movements, separate payment/deposit facts and history. Reads never assert handoff readiness or create a delivery record. |
| POST `/api/admin/reservations/:id/prepare`    | `{version,reason}`; CONFIRMED → PREPARING.                                                                                                                                                                                                                                                                                                                  |
| POST `/api/admin/reservations/:id/ready`      | `{version,reason}`; PREPARING → READY, with fresh assigned-unit physical eligibility.                                                                                                                                                                                                                                                                       |
| POST `/api/admin/reservations/:id/handover`   | `{version,reason,units:[{reservation_unit_id,recipient,occurred_at,evidence_id}]}`. Requires the exact complete current assignment set. Pickup shortcuts follow Owner decisions above; delivery requires READY.                                                                                                                                             |

Versions are viewed reservation versions (positive integer <2147483647). Reason
is trimmed 1–500 characters; actual per-unit recipient 1–150. Actual instants are
valid UTC `Z` strings with up to six fractional digits. Evidence is mandatory
unarchived private EVIDENCE from #24, never a product/public URL. One photo may
document both units; each unit retains its own recipient/time/evidence record.

The whole requested handover is atomic: quantity two creates both actual unit
movements or neither. It never substitutes a different physical unit, silently
partially hands over a booking, or fabricates PREPARED/READY events for a pickup
shortcut. Every explicit command appends actual previous/next status, operator,
reason, immutable evidence/context and redacted activity audit.

List ordering/filter dates use the original delivery appointment's Jakarta date
(falling back to rental start) for DELIVERY and operative rental start for PICKUP.
Future #48 rescheduling does not silently move an appointment or event date.
Delivery method/address/appointment are retained from the agreement when the
first fulfillment command records an identity; status and rental dates read from
the current reservation. A null identity/history means no fulfillment command,
not proof that a pickup/delivery occurred. Subsequent handover always rechecks
the current assignment and period after rescheduling.

## Shared gates and transaction

The existing shared allocator now exposes `assertHandoff` inside its Product
transaction. It validates all existing RESERVED assignments, active GOOD condition,
full rental-period collision/maintenance/buffer rules and prior physical history.
It deliberately ignores the future-unreturned allocation allowance: actual
handoff always requires prior physical return **and** inspection clearance.
Future-dated clearance cannot grant readiness. Actual handover cannot be recorded
before that unit's previous clearance, even if the unit is clear at command time.
No Owner/manual shortcut bypasses these checks or chooses replacement inventory.

Financial gates are shared internal functions in payments/finance. They use exact
integer strings/BigInt and the original `dp_due`/`deposit_expected`, not current
catalog prices or browser amounts. Current verified rental net (after VERIFIED
refunds) must cover DP; review/unresolved funds require reconciliation first.
The actual timestamp cannot borrow a later payment verification/review resolution.
Deposit requires actual held liability ≥ expected; no ledger row means held zero,
so an approved zero expectation needs no fabricated deposit movement. Actual
deposit collection must also precede each unit's recorded handover timestamp.
Previously used/refunded funds or a begun settlement cannot count as held deposit.

Product → fresh actor/session → reservation → deterministic physical/assigned-unit
rows → payment rows → deposit is the shared lock boundary. Current status/version,
exact assignment, time window, evidence, physical eligibility, DP and deposit are
rechecked after waiting. There is no provider call or automatic money movement.
Reservation version, physical timestamps, delivery/event/movement, audit and key
commit together; invalid second-unit proof or failed audit rolls everything back.
Financial payment/reservation status remain independent: ON_RENT can correctly
retain an unpaid final balance while verified DP suffices.

Same actor/key and normalized action/booking/body replay the immutable original
receipt after current authorization, before current version/lifecycle checks.
Changed request/action/booking conflicts; another key cannot double-hand over an
already advanced booking. Keys/bodies are not logged, only digests stored. Domain
receipt `{reservation,delivery_id,event_id,movements}` proves the recorded command,
not current state; consumers GET current fulfillment after success/replay. HTTP
request_id changes per request. Unknown network outcome requires explicit identical
key/body retry; no automatic POST retry is introduced.

Private audit includes the applied DP rule, Owner decision reference, synthetic
window reference where applicable, verified payment/minimum/deposit basis and
explicit skipped_statuses. Existing reservation activity timeline can show generic
fulfillment actions without recipient/evidence/contacts leaking into public logs.
The dedicated protected read retains detailed evidence for #53; no private data is
server-rendered by this backend slice. Public booking status continues to use the
existing independent reservation/payment projection.

Stable failures: 400 INVALID_REQUEST/INVALID_IDEMPOTENCY_KEY/INVALID_EVIDENCE;
401 AUTHENTICATION_REQUIRED; 403 role/CSRF denial; 404 NOT_FOUND; 409
RESERVATION_VERSION_CONFLICT, INVALID_STATUS_TRANSITION, UNIT_ASSIGNMENT_CONFLICT,
INVENTORY_NOT_AVAILABLE, PAYMENT_REQUIRED, PAYMENT_REVIEW_REQUIRED,
DEPOSIT_REQUIRED, HANDOVER_WINDOW_INVALID, IDEMPOTENCY_KEY_REUSED; and 503
BUSINESS_CONFIGURATION_REQUIRED when the required scheduling/window approval is
unavailable. Errors do not mutate statuses or report false success.

## Remaining production gates and rollout

**OPEN DECISION #12:** operating hours/turnaround/late or early handoff policy still
needs approval. The current scheduling boundary remains gated. Handover-window
fixtures are explicitly SYNTHETIC, copied on service creation, rejected in
NODE_ENV=production and never accepted from an HTTP request. Only the existing
validated loopback/dedicated local sandbox bootstrap injects a same-start-day
fixture; normal/production bootstrap does not. Even a fixture cannot hand over
outside the allocated rental period or bypass time ordering, finance or stock.
This is engineering test behavior, not a new production operating-hour default.

Migration `202611090003_fulfillment.sql` adds immutable deliveries,
fulfillment_events, per-assignment unit_movements and actor-scoped digest-only
command receipts. Same-reservation composite FKs tie all actual evidence to the
correct delivery/event/assignment; one HANDOVER per assigned unit is unique.
Insert guards require agreement identity, matching physical timestamp/state and
eligible private evidence. Historic method/address/time/recipient/evidence cannot
be overwritten/deleted, including after media archive or later returns. No
commercial seeds or prior migration changes occur. #54 may add return/repair
events through a reviewed migration, retaining these original handover records.

Apply the reviewed migration before backend rollout. Startup checks the new
schema but performs no DDL. Empty down/up is tested; populated or later-domain
rollback refuses and requires forward repair, never reset/CASCADE. Existing
financial, inventory and guest contracts remain intact.

## Verification

```powershell
npm run check
# Disposable TEST_DATABASE_ADMIN_URL only:
npm run test:db --workspace be
npm run test:contracts --workspace fe
npm run smoke --workspace be
```

Tests cover explicit Owner shortcuts/DP, delivery's full sequence, no financial
override, two-unit all-or-nothing stock/evidence failure, prior unreturned or
uninspected/future-cleared units, time ordering, verified refunds, maintenance
contention after Product wait, duplicate concurrent replay, actor revocation,
private reads/validation/CSRF/pagination, audit rollback, immutable history and
migration atomicity/down/up/refusal. Fixtures use current Jakarta dates and DB
UTC instants without inventing production prices or operating windows. CI and
actual test counts are recorded in the PR. Whole returns/inspection/deposit
lifecycle acceptance remains #58 after the dependent UI/operations issues merge.
