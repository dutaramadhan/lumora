# Guest checkout foundation (#32)

**Follow-up #39:** [MIDTRANS_SNAP.md](MIDTRANS_SNAP.md) now documents the optional
sandbox payment hook/orchestration around this hold engine. It commits attempt
identity with the hold and makes provider calls after commit; normal public
bootstrap remains closed and legacy hold-only receipts never gain a charge on replay.

Express implements the validation/atomic hold engine behind `POST
/api/reservations/checkout`. #39 owns real Snap initiation, attempts, failure
recovery and the completed checkout response. Current bootstrap deliberately
returns **503 CHECKOUT_NOT_READY** for a valid request: no approved production
scheduling or provider adapter is wired. Production cannot enable the hold-only
test injection. Catalog/quote checkout readiness and the customer UI remain closed;
this issue does not create unpayable public production holds.

## Request and validation

Use JSON (16 KiB limit), the exact configured public Origin/Referer, and an opaque
high-entropy `Idempotency-Key` (32–128 URL-safe alphanumeric/underscore/hyphen
characters, e.g. a fresh UUID or CSPRNG value). No login, booking cookie or session
is minted by this initial guest command; later scoped access remains #33.

Required fields follow API §5: fixed MVP `product_slug`, half-open
`rental_start/rental_end`, positive integer quantity, nested customer/event/fulfillment,
DP/FULL choice and `accepted_terms_version`. Unknown fields, client prices,
payment/status/unit authority and not-yet-supported package identifiers are 400.
The current published configuration UUID is also the terms version (#25);
missing/malformed consent is 400 and an old version is 409 TERMS_VERSION_CONFLICT.
No new tariff, lead time, event-date relationship or return/buffer rule is invented.

- Guest full name trims whitespace and is required (150 characters). Optional
  email trims to null when empty/absent and has bounded email syntax (254).
  Public checkout **never updates an existing customer profile** based on phone
  knowledge. Each booking preserves its own immutable name/phone/email snapshot.
- WhatsApp input removes ASCII spaces/parentheses/hyphens, maps Indonesian local
  `0...` to `+62...`, accepts `62...` as `+62...`, and retains explicit international
  `+...`. Canonical storage requires a nonzero-leading international digit shape
  up to 15 digits. Bare unprefixed numbers and `00...` are rejected. This is syntax
  normalization, not proof of a real WhatsApp account or service-area eligibility.
  #33 can reuse the normalizer; it must not turn a key/code alone into access proof.
- Event date must be a real calendar date. Notes are **optional**, normalized
  absent/null/blank to null, or trimmed bounded text up to 2500 characters.
- PICKUP accepts only `{type:'PICKUP'}`; it still requires approved pickup policy.
  DELIVERY requires `{type,region,address,preferred_time}`: `region` is an explicit
  approved #25 quote region, never inferred from free-form address. Address is
  bounded 2000 characters; time requires a valid offset-bearing timestamp and
  preserves up to six fractional digits when normalized to UTC. Extra relationships
  to rental/event dates and actual service/handoff hours remain #12.

Malformed input/key/JSON uses 400 INVALID_REQUEST; invalid calendar/period/duration
uses 400 INVALID_RENTAL_PERIOD. Unsupported delivery region is 400
DELIVERY_REGION_NOT_SUPPORTED. Origin violations are 403 CSRF_INVALID. In the
enabled internal engine, unpublished product is 404, missing/unapproved/synthetic
commercial configuration is 503 BUSINESS_CONFIGURATION_REQUIRED, and inventory
conflicts are 409 INVENTORY_NOT_AVAILABLE. Errors remain redacted/no-store.

## Atomic persistence and idempotency

The engine resolves the immutable MVP Product and enters #29's READ COMMITTED
Product lock before key lookup, current publication/policy reload and pricing.
It checks complete, sealed, approved PRODUCTION configuration and matching consent,
then uses #25's authoritative exact-integer quote. No client quote is trusted.
No provider/network call occurs under these locks.

The existing #28 `checkout_idempotency_keys` stores SHA-256 opaque-key and canonical
request digests under `guest_checkout_v1`, with a deferred reservation FK. Input
normalization gives stable fingerprints across JSON key order, presentation phone
aliases, optional blank notes/email and equivalent delivery instants. Request
fingerprints do not depend on session-secret rotation. Digests are private metadata,
not authentication credentials; raw keys/body/contact are never logged. Preserve
this version's normalization/replay contract in future adapters; no key purge or
retention default is added.

For a new key, key reference, customer lookup/initial insert, agreement, selected
unit rows and actor-free redacted audit commit together. Existing profiles are
locked but never overwritten by another unauthenticated booking. Product-first
locking serializes same-phone/public/Admin writers; future profile mutations must
respect the same order. The server captures one database instant immediately before
reservation insertion and uses it for created/updated and **exactly +30 minutes**
for hold expiry. The shared allocator chooses concrete units; quantity two is
all-or-nothing. Failure, including missing stock or audit failure, rolls back the
whole command and leaves no partial customer/reservation/key/assignment.

Same normalized key/body replays the original creation receipt (200, versus 201
for new creation); changed-body reuse is 409 IDEMPOTENCY_KEY_REUSED. Original
receipt reconstruction reads immutable agreement dates/quantity/prices from the
pricing snapshot and immutable code/creation/deadline. Later configuration edits,
reschedule, expiry/release or profile edits cannot change it. Retry does not renew
the deadline, allocate again or resurrect a released booking. Session-scoped current
status/balances are #33/payment work, never a projection unlocked by an idempotency
key. There is no automatic callback retry or deadline-driven release; #40/#41 own
verified expiry/reconciliation and unsafe late paid funds remain reviewable.

## Creation receipt and production gate

Only the isolated non-production engine currently returns the receipt. Its public
projection contains reservation ID, opaque random booking code, literal
`is_creation_receipt:true`, `creation_status:'AWAITING_PAYMENT'`, original created/
expiry dates, original rental dates/quantity and canonical integer-rupiah quote
components. The status names the original creation event, **not current booking or
payment truth**. Remaining-after-initial is a quote estimate, not a live balance;
expected deposit is not a collected liability or rental receipt.

`payment` reports `integration_status:'NOT_INTEGRATED'`, `snap_token:null` and
`redirect_url:null`. It does not invent a Payment domain state/attempt, provider
success or token. No private contact, address, event notes, policy text, profile ID
or physical unit ID is returned. There is no booking-access cookie/session. A past
receipt does not prove a live hold; consumers must honor the original deadline and
use future scoped lookup for current truth.

Startup passes no allocator to checkout and there is no environment/query/body
switch to enable it. Isolated tests explicitly inject the real #29 allocator with
synthetic scheduling plus disposable approved-policy fixtures. `NODE_ENV=production`
rejects even that injection. #39 must replace this hold-only gate with reviewed
approved scheduling/provider integration before opening public checkout; #12 and
launch/security review still apply. The
[package checkout extension](RENTAL_PACKAGES.md#checkout-dan-riwayat-pesanan-140)
adds optional package selection and a v2 pricing snapshot using the same
standing pool and checkout gate.

## Rollout and verification

Base checkout uses #28 customer/reservation/unit/key tables. Backend startup
also requires the #140 package migration. Production performs no startup DDL.
Historical pricing/policy/contact
immutability and deferred cardinality/FK constraints remain unchanged.

Four unit tests cover contact/calendar/optional-field normalization, microsecond
delivery instants and invalid/authority fields. Eight real HTTP/PostgreSQL cases
cover default/production gates, exact one/four-day quantity-two snapshots, same-key
cross-instance/retried/concurrent behavior, profile protection, policy/terms drift,
release/reschedule receipt stability, last-unit races, failed-audit rollback/retry,
withdrawal while waiting, privacy and no fake Snap. Run `npm run check`,
`npm run test:db --workspace be`, and `npm run smoke --workspace be`; compiled smoke
also proves the mounted endpoint remains fail-closed without payment integration.
