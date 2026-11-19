# Lumora — REST API Contract (MVP)

> **Status:** Interface specification derived from PRD §§5–9. Issue #18 selects the common technical contracts in [MVP contract decisions](development/decisions/0018-mvp-contracts.md). Minimum routes are PRD requirements; common envelopes, scalar encoding, sessions, pagination and the §7 Admin command paths are the implementation baseline. Endpoint-specific examples remain illustrative and need validation in their owning issues. Foundation health/404, Admin authentication/user access in §12 and catalog endpoints in §4 are implemented. Other domain endpoints and unapproved commercial policy are not implied.
>
> **Backend authority:** `be/` Express.js + TypeScript. **Frontend consumer:** `fe/` Next.js + TypeScript. **Business timezone:** `Asia/Jakarta`.

## 1. Interface principles

**Internal allocator #29:** [ALLOCATION.md](development/ALLOCATION.md) defines the shared Product-locked transaction and fresh eligibility checks for subsequent booking/maintenance/reschedule commands. Conflicts use `409 INVENTORY_NOT_AVAILABLE`; scheduling without recorded policy fails closed with `503 BUSINESS_CONFIGURATION_REQUIRED`. This adds no HTTP endpoint or public inventory hold. Synthetic scheduling fixtures cannot enable production behavior; #30/#31/#32 own route integration and #12 still blocks unresolved operational policy.

**Persistence milestone #28:** reservation/customer/allocation/maintenance/idempotency tables are now defined by [RESERVATION_PERSISTENCE.md](development/RESERVATION_PERSISTENCE.md). This adds no endpoint or implemented checkout/availability/lookup behavior. #29/#30/#32/#33 remain the owners of locking, eligibility, commands, replay, public-safe projection and authorization. Paired lookup must use immutable booking-time WhatsApp, not a later mutable customer profile. No internal snapshots or customer tables are automatically exposed over HTTP.

- All authoritative business APIs are served by Express.js at `/api/*`. A same-origin reverse proxy routes browser requests to the backend; Next.js does not implement a parallel business API.
- Request/response encoding: JSON UTF-8, except uploads and the incoming Midtrans provider webhook as required by provider specification.
- Rental dates are `YYYY-MM-DD` local business dates representing a half-open interval `[start, end)`. All instants use ISO-8601 timestamps with an explicit offset/UTC (`Z`).
- Owner-confirmed usage selection (5 November 2026): the customer UI offers a single day or an inclusive last day used, normalized to the existing exclusive `end` contract. Usage only on 5 November sends `start=2026-11-05&end=2026-11-06`; usage on 5–8 November sends `start=2026-11-05&end=2026-11-09` (four days). Never encode a single day with `start=end`. The exclusive end is not an approved physical return/handoff time; operational rules and explicit duration rates still apply. No endpoint or payload field changes are implemented by this documentation clarification.
- Monetary amounts are **integer Indonesian rupiah** in PostgreSQL. Business JSON transports canonical decimal strings (e.g., `"475000"`) to avoid JavaScript rounding; floating point and display-formatted currency strings are invalid. Quantities/counts remain JSON integers. See decision §2; display formatting belongs in the frontend.
- Server recalculates availability, pricing, deposits, DP and status; client-supplied amounts or availability must never be trusted as authoritative.
- Mutations that affect inventory or money are explicit commands with server validation, atomic persistence, idempotency where appropriate, and activity logging.
- Authentication/authorization is enforced by Express.js for each protected resource, regardless of frontend controls.
- Do not include secrets, raw unredacted webhook bodies, password hashes, customer lists or internal risk notes in public responses.

## 2. PRD-mandated minimum endpoints

| Method | Route | Auth | Purpose | PRD |
|---|---|---|---|---|
| GET | `/api/products/:slug` | Public | Published product contents, approved rental pricing and deposit terms | §9, FR-02 |
| GET | `/api/availability?start=&end=&quantity=` | Public | Provisional unit availability, no inventory hold | §9, FR-01; BR-01–06 |
| POST | `/api/reservations/checkout` | Public + idempotency key | Atomically hold concrete units, save pricing snapshot and initiate Snap | §9, PAY-01; BR-05–06 |
| POST | `/api/payments/:reservationId/final` | Verified booking customer or Admin | Create a new final-balance payment attempt | §9, PAY-06 |
| POST | `/api/webhooks/midtrans` | Signed / provider-verified request; no user session | Accept Midtrans notification and reconcile authoritative status | §9, PAY-02–05 |
| POST | `/api/booking/lookup` | Booking code + normalized WhatsApp; rate-limited | Access one booking's redacted customer-facing status | §9, FR-04 |
| * | `/api/admin/*` | Admin / Owner | Business administration: reservation, maintenance, payment, operation, deposit, reporting commands | §9, FR-07–12 |

A public booking lookup does **not** mean knowing the URL code alone is sufficient to reveal booking data. Follow-up actions use the server-stored opaque booking session selected in decision §4, scoped to the verified reservation and protected against CSRF.

## 3. Selected common response conventions

The PRD requires stable machine-readable error codes. Adopt these common business envelopes under issue #18; the current foundation health/404 and provider acknowledgements are compatibility exceptions (decision §2):

```json
{
  "data": { "example": true },
  "meta": { "request_id": "req_example" }
}
```

```json
{
  "error": {
    "code": "INVENTORY_NOT_AVAILABLE",
    "message": "Unit tidak tersedia pada periode yang dipilih.",
    "details": {}
  },
  "meta": { "request_id": "req_example" }
}
```

- `400` — `INVALID_RENTAL_PERIOD`, `INVALID_REQUEST` for malformed inputs.
- `401` — `AUTHENTICATION_REQUIRED` for missing/invalid protected session.
- `403` — `ACCESS_DENIED` or `CSRF_INVALID` for denied protected actions.
- `404` — `NOT_FOUND`; protect customer lookup against account/booking enumeration using a generic response.
- `409` — `INVENTORY_NOT_AVAILABLE`, `INVALID_STATUS_TRANSITION`, `IDEMPOTENCY_KEY_REUSED` for same key/different body, and PRD `PAYMENT_EXPIRED`.
- `429` — `RATE_LIMITED` on lookup, auth, and abuse-prone endpoints.
- `502` — `PAYMENT_PROVIDER_UNAVAILABLE` for failed/ambiguous provider initiation.
- `503` — `BUSINESS_CONFIGURATION_REQUIRED` or `PAYMENT_VERIFICATION_UNAVAILABLE` when the attempted command cannot safely proceed.

Do not expose detailed internal error stacks in public responses. Decide API versioning strategy before broad integration; the PRD specifies the non-versioned `/api/*` route surface for the MVP.

## 4. Public product and availability

### `GET /api/products/:slug`

Customer UI in #27 consumes this public read for `/`, the fixed product detail, `/terms` and `/privacy`. [PUBLIC_CATALOG.md](development/PUBLIC_CATALOG.md) records safe projections, unknown/error states, metadata and remaining contact/booking/launch gates. No request can preview drafts or establish booking/payment truth through the customer frontend.

Implemented by #23. Unpublished/withdrawn or unknown products return `404 NOT_FOUND` using the common envelope; query parameters never enable draft preview. Only an explicitly Owner-approved content revision is public. The response is `Cache-Control: no-store`. Example shape (the name is illustrative, not a seed/default):

```json
{
  "data": {
    "slug": "standing-rotary-premium",
    "name": "Nama produk yang disetujui Owner",
    "content_revision": "23000000-0000-4000-8000-000000000099",
    "description": null,
    "photos": [],
    "specifications": null,
    "published_rental_policy": null,
    "deposit_policy": null,
    "service_regions": [],
    "is_bookable": false
  }
}
```

The backend must not present an unapproved price or fabricated size, material, tiers or lighting as real specifications. Owner-managed published data must be explicit.

`specifications` is null or an ordered array of `{label,value}` strings supplied and approved by Owner. The public DTO excludes draft content, user/approval identifiers, internal unit IDs/conditions and audit data. #24 supplies `photos` as approved `{url,alt,width,height}` projections in upload order, or `[]`. #25 supplies approved PRODUCTION rental/deposit policies, region fees and legal terms with version IDs; absent/unapproved/synthetic policy stays null/empty. `configuration_readiness` separates commercial approval from checkout, and `is_bookable` remains false pending booking/payment/operational gates. Descriptive publication does not approve prices or media rights; commercial policy and photos require their own explicit Owner approvals.

Owner UI for these existing catalog/media/settings contracts is implemented in #26; [OWNER_EDITOR.md](development/OWNER_EDITOR.md) documents save/approve/withdraw/archive, unsaved/conflict and privacy behavior. Express remains authoritative; no contract or schema changes are introduced by the frontend.

### Implemented business configuration and quote (#25)

[BUSINESS_CONFIG.md](development/BUSINESS_CONFIG.md) defines the complete configuration schema, scalar limits, missing-setting codes and arithmetic. Owner `GET/PATCH /api/admin/settings`, `POST /api/admin/settings/approve`, `/withdraw` and `/preview` use authenticated RBAC, CSRF, version checks and atomic audit. Drafts append sealed revisions; approval requires deposit, fulfillment and terms. Legacy duration bounds may be null and are no longer required. The Settings editor sends an empty legacy `rates` array. Rates for new product and manual booking flows come from approved packages (#162). Synthetic versions never supply public commercial data.

Public `POST /api/products/:slug/quote` accepts `{rental_start,rental_end,quantity,fulfillment:{method,region?},payment_choice}` and returns `{snapshot,readiness}` with approved configuration/terms UUIDs and canonical integer-rupiah strings. Exact-duration unit rates, per-order delivery and separate per-unit deposit must be Owner-configured. DP defaults to ceil 50%; public adjustments/client prices are forbidden. No approved production policy gives `503 BUSINESS_CONFIGURATION_REQUIRED`; invalid period/region gives 400. Quotes are advisory/no-store and do not hold inventory or enable checkout. Owner preview can record an explicitly reasoned signed adjustment with immutable private authorization/audit. Actual reservation snapshots and terms/version recheck under Product lock remain #28/#32; client quotes are never charge authority.

### Implemented media routes (#24)

The binary upload, public/private access and Owner approval/withdraw/archive contracts are in [MEDIA.md](development/MEDIA.md). Express owns `/api/admin/media/*` and `/api/media/:id`. Supported JPEG/PNG/WebP originals are private, bounded and immutable; only sanitized, explicitly approved product previews may be public. Evidence never becomes public catalog media. Owner archive is a soft removal preserving originals/FK references and audit. No public original URL, path/URL storage or destructive delete is provided.

### Implemented rental package offers and quote (#91)

`GET /api/products/:slug/packages` exposes approved production package offers.
`POST /api/products/:slug/packages/:id/quote` accepts a pinned package revision
and returns an advisory v2 snapshot. Daily packages add `description`, use empty `items`, and store one `rates` entry for day 1. The server multiplies that approved price by days and quantity. Legacy revisions keep exact-duration pricing. Owner-only `/api/admin/packages` manages
drafts, approval, archive and preview. See the
[package endpoint contract](development/RENTAL_PACKAGES.md). Product quote v1
and the current checkout contract remain compatible.

### Implemented Owner catalog commands (#23)

All paths below are prefixed `/api/admin/products/:slug`, for the one immutable `standing-rotary-premium` slug. They require active OWNER authentication; unsafe methods require JSON plus matching CSRF and Origin/Referer. Responses use the common envelope and private no-store caching.

| Method/path | Input | Success data |
|---|---|---|
| GET `/` | No body | `{id,slug,version,draft,published,units}`; revision objects are `{id,content}` or null |
| PATCH `/` | Current `version` and at least one of `name`, `description`, `specifications` | `{version,draft:{id,content}}`; appends immutable draft revision |
| POST `/publish` | Current `version`, exact current `revision_id`, literal `approved:true` | `{version,published_revision}`; records Owner approval and publishes only this revision |
| POST `/unpublish` | Current `version` only | `{version,published_revision:null}`; retains all revisions/approvals |

Content limits: name 120 characters, description 4000, specifications at most 20 entries (label 80/value 300, both nonempty). Strings trim outer whitespace; empty name/description normalize to null; specifications may be null or an empty array. Publish requires a nonempty name; missing optional real specifications remain null. Global admin JSON limit remains 16 KiB, including encoded Unicode. Unknown fields (including prices, photo URLs, slug, IDs, units and availability) are rejected with `400 INVALID_REQUEST`. `version` is a positive integer below 2147483647. There is no create/delete product/unit or unit-condition mutation endpoint here.

Conflicts: `PRODUCT_VERSION_CONFLICT` for stale version/revision, `PRODUCT_CONTENT_INCOMPLETE` for a draft without a name, `INVALID_STATUS_TRANSITION` for already published/unpublished commands (all 409). Missing product is 404; unauthorized/inactive/revoked sessions are 401; Admin gets 403. Product mutations serialize on the product row, recheck actor/session after locks, append revision/approval and audit atomically. Draft edits leave the public revision unchanged until explicit approval/publication. Old revisions are never rewritten, preserving future historical references; actual reservation snapshots remain #28/#32.

### `GET /api/availability?start=2026-12-12&end=2026-12-13&quantity=2`

Customer integration #34 uses [CUSTOMER_AVAILABILITY.md](development/CUSTOMER_AVAILABILITY.md): inclusive usage-date selection normalizes to the existing `start/end/quantity` query; responses must echo that request and satisfy the typed provisional-count contract. Input edits abort/invalidate old results; 409/errors preserve input for recheck. No frontend quote, hold or checkout command is added, and missing #12 operational approval remains a visible unavailable state.

Implemented by #30 using the shared #29 eligibility query. The example assumes published configuration and approved scheduling; current unresolved #12 operational policy fails closed rather than advertising a count. See [AVAILABILITY.md](development/AVAILABILITY.md).

Response shape (also includes standard `meta.request_id`):

```json
{
  "data": {
    "start": "2026-12-12",
    "end": "2026-12-13",
    "requested_quantity": 2,
    "available_quantity": 2,
    "can_fulfill": true,
    "is_provisional": true
  }
}
```

Validation and guarantees:

- `start < end`; Operational buffer and stock policy apply. Availability has no configured minimum or maximum duration.
- All three query fields are required scalar strings. Strict calendar dates use `YYYY-MM-DD` (1000–9999, matching quote/allocation validation); quantity is a positive integer representable by PostgreSQL INTEGER. Duplicate, nested and unknown query parameters, including package/policy/product overrides, are rejected. Invalid date/bounds/duration returns `400 INVALID_RENTAL_PERIOD`; invalid quantity/query shape returns `400 INVALID_REQUEST`.
- Request quantity is a positive integer and is fulfilled only when sufficient eligible stock is available for the requested dates.
- Availability counts concrete units after checking live holds, allocated reservations, maintenance, inactive/damaged condition and physical handoff/inspection restrictions.
- The response is **advisory only**. No row is reserved until checkout's transactional hold succeeds.
- Success uses `200` even when requested quantity cannot be fulfilled (`can_fulfill:false`, real count 0/1); booking conflicts remain `409`. Every routed response is `Cache-Control: no-store`, with no booking session, cookie, hold, internal unit IDs or restriction details. Unpublished product returns `404 NOT_FOUND`; missing/withdrawn/synthetic commercial policy or unapproved scheduling returns `503 BUSINESS_CONFIGURATION_REQUIRED`, never a fabricated zero. Database failures return a redacted error rather than an availability result.
- A request exceeding availability must be rejected appropriately; PRD acceptance AC-02 explicitly expects `409` for quantity above current stock in booking attempt.

## 5. Guest checkout and booking lookup

### `POST /api/reservations/checkout`

Package checkout (#140) adds optional `package: {id, revision_id}`. The
server rechecks the approved selection under the Product lock. A missing,
withdrawn or stale selection returns 409 `PACKAGE_VERSION_CONFLICT`. Package
receipts and protected booking views include the stored
`package: {id, revision_id, name, items, description?}`. Omitting the selection preserves
the existing v1 contract. See [checkout and booking history](development/RENTAL_PACKAGES.md#checkout-dan-riwayat-pesanan-140).

**#32 foundation:** [CHECKOUT.md](development/CHECKOUT.md) implements server validation, immutable agreement, exact 30-minute atomic hold and durable idempotency. Normal bootstrap currently returns `503 CHECKOUT_NOT_READY` for valid requests until #39 provider integration and approved scheduling are ready. Hold-only execution is explicit isolated non-production test wiring, never an environment/request toggle. No Snap success or payment state is fabricated.

Required header: `Idempotency-Key: <unique client-generated opaque key>`. Decision §3 defines scope, normalized request matching, retry and retention safety.

Example **request contract proposal**:

```json
{
  "product_slug": "standing-rotary-premium",
  "rental_start": "2026-12-12",
  "rental_end": "2026-12-13",
  "quantity": 1,
  "customer": {
    "full_name": "Contoh Pelanggan",
    "whatsapp": "+6281234567890",
    "email": null
  },
  "event": {
    "date": "2026-12-12",
    "notes": ""
  },
  "fulfillment": {
    "type": "DELIVERY",
    "region": "owner-defined-region",
    "address": "Alamat contoh untuk pengujian",
    "preferred_time": "2026-12-12T09:00:00+07:00"
  },
  "payment_choice": "DP",
  "accepted_terms_version": "11111111-1111-4111-8111-111111111111"
}
```

`PICKUP` is also supported; delivery requires an address and preferred time. The nested shape and `accepted_terms_version` are the issue #18 baseline. Email/notes are optional, including absent or empty notes. Event date must be valid; any extra relationship to the rental range remains an owner decision and must not be invented.

Creation-receipt response for the non-production hold engine (synthetic illustrative amounts and identifiers; completed provider checkout remains #39):

```json
{
  "data": {
    "reservation_id": "res_example",
    "booking_code": "BOOKING-EXAMPLE",
    "is_creation_receipt": true,
    "creation_status": "AWAITING_PAYMENT",
    "created_at": "2026-12-01T07:00:00Z",
    "hold_expires_at": "2026-12-01T07:30:00Z",
    "rental_start": "2026-12-12",
    "rental_end": "2026-12-13",
    "quantity": 1,
    "price": {
      "currency": "IDR",
      "rental_subtotal": "1000",
      "delivery_fee": "0",
      "rental_total": "1000",
      "deposit_expected": "0",
      "dp_due": "500",
      "initial_payment": "500",
      "remaining_after_initial_payment": "500"
    },
    "payment": {
      "integration_status": "NOT_INTEGRATED",
      "snap_token": null,
      "redirect_url": null
    }
  }
}
```

The receipt example uses **synthetic illustrative amounts**, not production prices/defaults. Actual components always come from the approved server quote as canonical integer-rupiah strings. New creation is 201; same normalized key/body replays the original receipt with 200, and changed-body reuse is 409 IDEMPOTENCY_KEY_REUSED. `creation_status` describes the creation event, not current reservation/payment state; replay never extends its deadline or restores released allocations. Delivery requires an explicit approved region in addition to address/time (the existing #25 quote rule). Accepted terms must be a current published configuration UUID; malformed input is 400 and stale consent is 409 TERMS_VERSION_CONFLICT. Pickup/notes/email normalization and private projection are detailed in CHECKOUT.md. The completed Snap checkout response remains #39; no token or provider payment is created here.

**Backend transaction sequence:** validate request → lock product/allocation domain → recheck inventory/maintenance/physical readiness → assign `quantity` specific units atomically → store hold + immutable price/policy snapshot + request idempotency record → commit → create Snap attempt with expiry aligned to 30-minute hold → return token/redirect. Compensation and reconciliation must safely handle provider creation failure without leaving indefinite holds. Network calls must not hold DB transaction locks open.

The #35 `/checkout` frontend consumes the preceding quote/creation contracts;
see [CUSTOMER_CHECKOUT.md](development/CUSTOMER_CHECKOUT.md) for stale quote invalidation,
current consent and same-payload/key retries. This adds no API field, business
policy or provider integration. Public checkout remains fail-closed under #32.

### `POST /api/booking/lookup`

Implemented in #33. Full session, throttling, projection and failure contract:
[BOOKING_ACCESS.md](development/BOOKING_ACCESS.md). Request:

```json
{
  "booking_code": "BOOKING-EXAMPLE",
  "whatsapp": "+6281234567890"
}
```

Return: **one booking only**, with current reservation status, rental period,
quantity, product slug and original agreement amounts, plus `csrf_token` and
`context_expires_at`. #45 adds `server_time` and a separate `rental_payments`
projection of exact current net/outstanding/refunds/review/overpaid, aggregate state,
pending/review counts and the newest ten redacted local attempts. The legacy
`financials.available:false`/null placeholder remains for compatibility and unknown
deposit lifecycle; rental consumers use the additive projection. See
[CUSTOMER_PAYMENTS.md](development/CUSTOMER_PAYMENTS.md). Never reveal customer PII, internal
unit IDs, sensitive events or Admin notes. Failed pairing of code and immutable
booking-time WhatsApp returns generic `404 NOT_FOUND`. Fixed 15-minute quotas
allow 20 attempts per socket source and 5 per code; excess returns 429.

**Selected technical choice:** successful paired lookup establishes the opaque, booking-scoped HttpOnly session in decision §4. It authorizes only that reservation, expires after the specified security lifetime and is not equivalent to code-only access. Required CSRF proof accompanies subsequent mutations.

### `GET /api/booking/:reservationId` (supplementary status refresh)

Implemented in #33 for backend-verified status refresh. The booking session must
match this reservation; returns the same redacted projection and scoped CSRF
token with private no-store caching. Missing/expired context returns
`401 AUTHENTICATION_REQUIRED`; a different/unknown reservation returns generic
`404 NOT_FOUND`. No code-only access or customer account is introduced. The
independent `lumora_booking` HttpOnly cookie expires after 15 minutes. JSON
`POST /api/booking/logout` with `{}`, exact Origin/Referer and `X-CSRF-Token`
revokes it atomically with audit and returns `{logged_out:true}`. See
[BOOKING_ACCESS.md](development/BOOKING_ACCESS.md) for cookie flags and future-command guards.

## 6. Final payment, Midtrans and reconciliation

**Explicit local trial:** [LOCAL_SANDBOX.md](development/LOCAL_SANDBOX.md) documents
the development-only marked database/bootstrap and scoped operator Status API sync.
It uses these same checkout/payment/booking contracts and server verification;
there is no public force-paid route or production scheduling permission.

**Sandbox initiation #39:** [MIDTRANS_SNAP.md](development/MIDTRANS_SNAP.md) records the
optional initial-payment engine: atomic hold/attempt before unlocked provider
request, cached session replay, compensation and durable uncertain-state handoff.
Enabled non-production engine receipts can return `payment:{integration_status:
READY,payment_id,order_id,status:PENDING,snap_token,redirect_url}`. This does not
verify payment. Normal bootstrap remains CHECKOUT_NOT_READY; production scheduling,
verified callbacks/release and frontend integration are not enabled by credentials.

**Storage foundation #38:** [PAYMENT_PERSISTENCE.md](development/PAYMENT_PERSISTENCE.md)
implements internal attempts/events/refunds and derived balances, not the routes
below. Booking DTOs remain unchanged (`financials.available:false`); no client
amount/status gains authority. Provider verification, CSRF/RBAC commands and live
financial projection are implemented by #40/#42/#45 as documented above.

**Customer consumer #36:** `/booking` and `/booking/[code]` use the preceding
lookup/read/logout contracts with no-store transport, exact scope validation and
CSRF logout. See [CUSTOMER_BOOKING.md](development/CUSTOMER_BOOKING.md). The consumer adds no
response fields in its original scope. Follow-up #45 now adds the explicit rental
projection, Snap redirect and scoped final consumer; operational event history
and deposit lifecycle remain unavailable.

### `POST /api/payments/:reservationId/final`

**Implemented scoped engine (#42):** [FINAL_PAYMENTS.md](development/FINAL_PAYMENTS.md)
defines Admin/Owner or booking-scoped session + CSRF, empty JSON body and UUID
idempotency key, exact current net outstanding, immutable ledger-basis checks,
unique FINAL orders, once-only Snap dispatch and verified receipt/review behavior.
Success is the common envelope with READY payment fields, 201/new or 200/replay.
Unapproved scheduling returns `503 FINAL_PAYMENT_NOT_READY`; normal bootstrap
remains gated. No browser amount or automatic final cancellation/replacement is enabled.

- Requires verified access to **this** reservation or Admin authorization.
- Backend checks actual net paid rental amount and outstanding balance; never trusts a caller-specified balance.
- Creates a **new** payment attempt and unique Midtrans order ID, never reuses the DP order ID.
- Expiration and payment-method eligibility must honor the approved payment schedule and provider behavior.
- Proposed success data: `{ "payment_id": "...", "order_id": "...", "status": "PENDING", "snap_token": "..." }`.

### `POST /api/webhooks/midtrans`

**Implemented sandbox handler (#40):** [MIDTRANS_NOTIFICATIONS.md](development/MIDTRANS_NOTIFICATIONS.md)
defines bounded JSON/signature + authoritative Status API verification, exact
identity/fraud checks, atomic receipt/hold confirmation, replay and late/reversal
review. Success is `200 {"received":true}` without private IDs. 400/401 reject
malformed/forged input, 422 rejects known mismatches, 503 requests retry when
provider proof is unavailable. No Admin cookie/CSRF authenticates this route.
Missing sandbox configuration leaves it unmounted. Release scheduling, final
payments and review/refund resolution remain #41–#44.

- Public HTTPS endpoint, **not** authenticated by Admin cookies.
- Verify the notification using provider signature and/or authoritative Midtrans Status API as applicable.
- Compare order ID, merchant identity, amount, transaction status and fraud indicators before storing any financial state change.
- Treat verified `settlement` and eligible `capture` as success; `pending` never confirms. Map provider cancel/deny/expire safely.
- Idempotently process duplicates, delayed and out-of-order notifications; terminal paid/refunded states must not silently regress.
- Update payment records and reservation state within a transaction, with meaningful `PaymentEvent` audit.
- A verified paid attempt against an expired/unsafe reservation becomes `PAID_NEEDS_REVIEW` and requires Admin action; do not silently reallocate inventory.
- The handler must respond appropriately to provider retries and must not divulge sensitive internal diagnostics.

Provider implementation must use current official references:
- https://docs.midtrans.com/docs/snap
- https://docs.midtrans.com/docs/https-notification-webhooks

### Scheduled reconciliation (internal job; not necessarily a public endpoint)

**Implemented sandbox worker (#41):** [PAYMENT_RECONCILIATION.md](development/PAYMENT_RECONCILIATION.md)
defines durable per-reservation leases, bounded retries/review, shared verification,
known Snap capability revocation, provider recheck and atomic hold release. There
is no public scheduler endpoint or force-release command. Provider 404 or outage
alone never authorizes release; task/audit state exposes unresolved cases. Owner
policy and production-provider access remain gated.

- Check unresolved/overdue `PENDING` provider payments via status API **before** hold release when required by PRD PAY-05.
- Record mismatches and late paid funds for Admin review.
- Make expiry/release idempotent; avoid assuming the browser or provider callback alone is final payment truth.
- Gateway refund initiation is separate from reservation cancellation and must be verified before financial reporting reflects it.

## 7. Selected Admin endpoint groups

**Payment workspace (#46):** [ADMIN_PAYMENTS.md](development/ADMIN_PAYMENTS.md)
defines Admin/Owner operational reads: `GET /api/admin/payments` with exact
source/status/booking_code and scoped after cursor (25 rows),
`GET /api/admin/payments/:id` with independent events_after/refunds_after history
cursors (50 events/25 refunds), and `GET /api/admin/payment-bookings/:code` for
no-payment lookup. Snapshot reads recheck authority, retain exact money and
necessary references/actors, and exclude capabilities/secrets/customer contacts.
Owner-only refund/case commands remain unchanged. All reads are private/no-store.

**Payment review (#44):** [PAYMENT_REVIEW.md](development/PAYMENT_REVIEW.md) defines
Owner-only `GET /api/admin/payment-review-cases[/:reservationId]` and explicit
`POST /api/admin/payment-review-cases/:reservationId/resolve`. Commands require
latest state token, CSRF, UUID idempotency, approval, reason and policy/evidence
reference. Complete verified refunds or fresh provider proof plus safe shared
allocation authorize closure. New evidence reopens cases; production scheduling
gates remain. There is no automatic refund or force release.

**Implemented manual finance (#43):** [MANUAL_FINANCE.md](development/MANUAL_FINANCE.md)
defines Admin/Owner actual receipt records and Owner-only refund request/verify/
manual-pending-cancel commands. Refunds reserve budget while PENDING and reduce
receipts only after explicit manual or bank-confirmed provider verification.
All commands use session/CSRF, UUID idempotency, fresh role checks, exact amounts
and atomic evidence/event/audit persistence. No automatic refund or provider
disbursement endpoint is added; route/body/error details are in that guide.

The PRD requires `/api/admin/*` functionality but does not name individual commands. Issue #18 adopts the paths below as the common implementation baseline; payload/state details and owner-only grants remain subject to the owning issues and approved policy. This is not implementation evidence.

| Method/path | Role | Purpose / important rule |
|---|---|---|
| `POST /api/admin/auth/login` | Public credentials | Establish secure session; throttle login attempts |
| `POST /api/admin/auth/logout` | Admin, Owner | Destroy session |
| `GET /api/admin/me` | Admin, Owner | Return minimal identity/role |
| `GET /api/admin/dashboard` | Admin, Owner | KPIs and today's scheduled operations |
| `GET /api/admin/reservations` | Admin, Owner | Filtered/paginated booking list |
| `GET /api/admin/reservations/:id` | Admin, Owner | Full scoped booking timeline, payments and unit allocations |
| `POST /api/admin/reservations` | Admin, Owner | Manual/WhatsApp booking using **same** allocation service |
| `POST /api/admin/reservations/:id/reschedule` | Admin, Owner | Revalidate unit/date conflicts under shared lock |
| `POST /api/admin/reservations/:id/cancel` | Admin, Owner | Record reason/policy, safely release future allocation; no automatic refund |
| `POST /api/admin/reservations/:id/approve-without-payment` | Owner only | Document reason/approval and audit |
| `GET /api/admin/calendar` | Admin, Owner | Calendar by date/unit with maintenance blocks |
| `GET /api/admin/inventory` | Admin, Owner | Paginated unit list with `page` and `page_size` |
| `POST /api/admin/inventory` | Admin, Owner | Add one inactive unit with an automatically assigned code |
| `POST /api/admin/inventory/:unitId/maintenance` | Authorized Admin/Owner | Under booking serialization; reject unsafe overlaps |
| `GET /api/admin/payments` | Admin, Owner | Gateway/manual payment list and outstanding amounts |
| `POST /api/admin/reservations/:id/manual-payments` | Admin, Owner | Record actual amount/method/time/reference/evidence and actor |
| `GET /api/admin/payments/reconciliation` | Admin, Owner | Review mismatch / paid-without-allocation cases |
| `GET /api/admin/deliveries` | Admin, Owner | Upcoming and completed delivery/pickup events |
| `POST /api/admin/reservations/:id/handover` | Admin, Owner | Record real unit-level handoff with recipient/time/evidence |
| `POST /api/admin/reservations/:id/prepare` | Admin, Owner | Explicit CONFIRMED → PREPARING, reason/version/idempotency |
| `POST /api/admin/reservations/:id/ready` | Admin, Owner | Explicit PREPARING → READY with assigned-unit physical checks |
| `GET /api/admin/reservations/:id/fulfillment` | Admin, Owner | Private current fulfillment, payment/deposit basis, actual unit movements and event history |
| `GET /api/admin/returns` | Admin, Owner | Pending and completed per-unit return tasks |
| `POST /api/admin/reservation-units/:id/return` | Admin, Owner | Record unit return and inspection, condition and damage |
| `POST /api/admin/reservations/:id/deposits/collect` | Admin, Owner | Record manual deposit receipt; not rental income |
| `POST /api/admin/reservations/:id/deposits/settle` | Admin, Owner | Track used/refunded movements; do not exceed collected deposit |
| `GET /api/admin/reservations/:id/deposits` | Admin, Owner | Exact deposit liability, financial damage assessment and paginated private history |
| `POST /api/admin/reservations/:id/deposits/damage-receipts` | Admin, Owner | Actual manual damage receipt, separate from rental and deposit collection |
| `GET /api/admin/customers` | Admin, Owner | Customer directory with literal `name`, normalized exact `whatsapp`, and `after` cursor |
| `GET /api/admin/customers/:id/history` | Admin, Owner | Customer profile and paginated reservation history using `after` |
| `GET /api/admin/expenses` | Admin, Owner | Expenses list with optional `category`, `start/end` (WIB), and `after` |
| `POST /api/admin/expenses` | Admin, Owner | Record actual expense with CSRF and UUID `Idempotency-Key` |
| `GET /api/admin/reports/cash-summary` | Owner | Period cash and current balances. Requires WIB `start/end`. |
| `GET /api/admin/reports/outstanding` | Owner | Paginated booking balances and payment attention. See [Cash reports](development/CASH_REPORTS.md). |
| `GET /api/admin/settings` | Owner | Owner settings / policies |
| `PATCH /api/admin/settings` | Owner | Approved published business configuration with audit |

**Important:** The Admin API must also support product/content editing, unit damage and repair closure, verified refund workflows and user management per PRD. The exact routes, command separation and authorization matrix belong in their respective implementation issues rather than being prematurely hard-coded here.

**Implemented unit returns #54:** [Unit returns](development/UNIT_RETURNS.md) defines the protected return list and detail, per-unit receipt, inspection, damage review and repair closure. All commands are versioned, idempotent and audited.

**Implemented fulfillment #52:** [FULFILLMENT.md](development/FULFILLMENT.md) defines protected delivery list/detail and prepare/ready/handover payloads. Handover requires the exact complete assigned-unit set with per-unit recipient/UTC time/private evidence, shared allocator safety, verified snapshot DP and actual held deposit. Owner 9 Nov 2026 allows pickup directly from CONFIRMED/PREPARING; delivery still requires READY. Commands are reasoned/versioned/idempotent/audited and atomic for both units. Current and actual-time finance/inspection gates reject unsafe or backdated claims; no replacement unit or automatic financial action occurs. Operational-hour/window production approval remains #12; validated local sandbox uses an explicit synthetic same-start-day fixture only. The detail response includes `reservation.dp_due`, the original snapshot minimum in integer rupiah. [Fulfillment UI #53](development/FULFILLMENT_UI.md) consumes these protected endpoints and the deposit ledger. Returns and inspection are tracked in #54.

**Implemented deposit #55:** [DEPOSITS.md](development/DEPOSITS.md) specifies the authenticated read/collect/settle/damage-receipt schemas, ledger versions, positive movements, immutable after-inspection assessment, evidence/actor/time/attestations and stable conflicts. Commands are Product-serialized, audited and idempotent. Expected amounts never imply receipt; damage cash and used deposit share one damage budget without rental credit. All-unit sealed inspection is required; #54 owns that physical writer, so settlement remains fail-closed until facts exist. The operational list/detail's expected-only `available:false` projection now uses `DEPOSIT_LEDGER_SEPARATE_ENDPOINT`; actual amounts are available only from this dedicated private endpoint. No automatic money transfer, clearance or policy default is added.

## 8. Authorization, CSRF and scope

**Frontend consumer #50:** [Admin reservations/calendar UI](development/ADMIN_RESERVATION_UI.md)
consumes the #48/#49 contracts with strict scoped decoding, inclusive usage-date
normalization, review dialogs and explicit same-key retry. It reloads current
projections after command receipts and retains Admin session/privacy shielding.
No Next.js business endpoint, schema, payment authority or new API contract is added.

**Implemented operational reads #49:** [contracts and sources](development/OPERATIONAL_QUERIES.md)
defines protected GET `/api/admin/reservations`, `/:id`, `/api/admin/calendar`
and `/api/admin/dashboard`. Filter-bound keyset pagination, fresh Admin/Owner
authority and one repeatable database snapshot apply. Calendar schedules never
assert physical readiness; dashboard stock remains policy-gated and provisional.
Actual rental receipts/refunds/review funds are distinct from deposit expectations;
actual deposits are omitted from this expected-only projection and read through
the dedicated [#55 ledger](development/DEPOSITS.md); operational event APIs remain separate.
Reservation/calendar screens are implemented in #50; dashboard UI remains #57.

**Implemented reservation commands #48:** [Admin reservations](development/ADMIN_RESERVATIONS.md)
defines POST `/api/admin/reservations`, `/:id/reschedule`, `/:id/cancel` and
Owner-only `/:id/approve-without-payment`. They require actor-scoped idempotency,
fresh session/CSRF, reason and version on existing agreements; cancellation and
approval/date changes record a policy reference. Creation verifies the selected `booking.package: {id,revision_id}` inside the Product lock and saves the package quote and approved content in the immutable snapshot. Stale or archived packages return `409 PACKAGE_VERSION_CONFLICT` for new commands. Prior receipts replay even after archive. Explicit legacy requests still use the published base rate when one exists; otherwise they fail closed. The hold records no payment. Shared Product locking,
physical-history checks, immutable prices and original hold expiry apply.
Production rescheduling stays gated pending #12; only explicit synthetic
same-duration/no-price-change fixtures run. Cancellation never creates a refund;
late verified funds require review. Scoped reads are implemented in #49;
reservation screens are implemented in #50.

**Implemented inventory #31:** [INVENTORY.md](development/INVENTORY.md) documents Admin/Owner `GET /api/admin/inventory`, paginated `GET /:unitId/history`, and POST `/:unitId/condition`, `/:unitId/maintenance`, `/:unitId/maintenance/:maintenanceId/cancel`. Commands require JSON, CSRF, reason, optimistic version and actor-scoped `Idempotency-Key`. Product serialization and fresh session/role/conflict checks govern both first execution and replay. No public inventory IDs/history are exposed; maintenance creation still requires #12 scheduling approval and repair closure remains #54.

**Add inventory unit #154:** Send JSON `{}` with an actor-scoped `Idempotency-Key` and CSRF token. Returns `201` with `{unit}`, or `200` with the original receipt on replay. The unit starts inactive with unknown condition and records a `UNIT_CREATED` history event. Assess and activate it through the condition command. Availability covers all eligible units across packages. Checkout allocates the full quantity atomically.

**Inventory workspace/supporting reads #51:** [INVENTORY_UI.md](development/INVENTORY_UI.md) defines authenticated `GET /api/admin/inventory/:unitId/summary` (current/unresolved physical allocations, earliest future booking and current/future maintenance; explicit no availability assertion), paginated `GET /:unitId/photos` and idempotent `POST /:unitId/photos` with `{version,evidence_id,caption,reason}`. Photo attachment references private EVIDENCE, bumps unit version and records actor/reason/audit without altering condition or clearance. The frontend consumes existing #31 commands and #24 private uploads/content; original receipts require current-state reload. Policy approval and inspection/repair/settlement remain separate.

| Actor | Authentication | Authorization |
|---|---|---|
| Guest | No account for public browse/checkout | Cannot view another booking; rate-limit booking creation and lookup |
| Verified booking customer | Booking code + WhatsApp, then server-stored scoped session (decision §4) | Only own booking status and permitted final-payment flow |
| Admin | Password login + secure session cookie | Operational commands; pricing/settings/owner-only finance restricted |
| Owner | Password login + secure session cookie | All Admin features and owner-governed settings |
| Midtrans provider | Verified signature and/or authoritative status | Only provider event endpoint; never an Admin session |

For session-authenticated unsafe methods (`POST`, `PATCH`, etc.), apply CSRF protections. Production cookies must be appropriately `HttpOnly`, `Secure`, and `SameSite` configured. Require TLS, enforce origin/CSRF policies and prevent sensitive provider information from entering frontend bundles.

## 9. Validation and integrity checklist

- Required booking fields; valid normalized WhatsApp; terms consent and policy version.
- Delivery-specific address and preferred date/time; region and fees validated on backend.
- Date range and quantity; no client authority over available stock or pricing.
- 30-minute hold expiry aligned with configured Midtrans payment methods.
- All-or-nothing multi-unit booking; concurrency-safe lock protocol shared by Admin booking, public booking and maintenance.
- Invalid allocation/state transitions produce stable errors and audit appropriate failures.
- Refunds and deposits separately verified/accounted; negative amounts prohibited; no overdrawing collected deposits.
- Payment attempts remain unique; retries/dedup cannot double-count funds.
- Rate limits, request-size limits, schema validation, typed response/error contracts and safe file uploads.

## 10. Contract test matrix and unresolved decisions

#37's [contention evidence](development/INVENTORY_CONTENTION.md) verifies the implemented
checkout hold engine and authenticated inventory command routes in separate
processes against PostgreSQL. Conflicting commands must return
`409 INVENTORY_NOT_AVAILABLE` and leave no partial state. This adds no HTTP route
or production enabling switch; manual reservation APIs and provider verification
remain their owning issues.

| PRD scenario | API and service proof |
|---|---|
| AC-01–04 | `GET /availability`, `POST /reservations/checkout`, Admin reservation/maintenance commands; DB-backed concurrency tests |
| AC-05–07 | Checkout, Midtrans webhook and reconciliation; invalid signatures, duplicate/out-of-order events, abandoned holds |
| AC-08 | Initial DP, final payment, verified refund, manual payment and audit; computed balances |
| AC-09 | Admin per-unit return/inspection and deposit settlement; damaged unit remains blocked |
| AC-10 | Booking lookup and Admin RBAC/CSRF; no leakage and rate limits |

**Selected common decisions:** see [issue #18 baseline](development/decisions/0018-mvp-contracts.md) for booking-scoped sessions, pagination/sorting, Admin command routes, money/time encoding, snapshots/refunds and lock/reconciliation ordering. Provider-specific signatures/response details, method expiries, upload/storage/retention, owner policies and permitted recovery actions remain in their owning issues. The decision's eligibility table explicitly identifies owner-blocked semantics.

No endpoint in this document should be described as implemented until source code, tests and actual runtime behavior confirm it.

## 11. Implemented foundation health endpoint (issue #14)

`GET /api/health` is a technical readiness endpoint implemented by Express, not a booking/availability check. It requires no session and returns no configuration, credentials, customer data or provider details. Responses include `Cache-Control: no-store`.

| HTTP status | JSON | Meaning |
|---|---|---|
| `200` | `{"status":"ready"}` | The HTTP listener is running and a live PostgreSQL readiness query succeeds |
| `503` | `{"status":"not_ready"}` | Startup is not ready or shutdown has begun |

Issue #16 extends this endpoint to PostgreSQL connectivity. Invalid/missing DB configuration or initial connection failure prevents startup; a later database failure returns 503 without disclosing details. This does not prove that domain migrations, provider integrations or business workflows are ready. During shutdown new connections are refused once the listener closes. The 503 response describes requests that can still reach the handler while it is not ready.

Unimplemented routes return `404 {"error":{"code":"NOT_FOUND"}}`. This minimal foundation response is a compatibility exception; implemented domain APIs use §3 and the #18 baseline. Availability and private inventory commands are implemented as documented above; checkout/payment and remaining rental-operation routes still belong to their owning issues. Admin authentication is documented in §12.

## 12. Implemented Admin authentication (issue #19)

All auth responses use the §3 business envelope and `Cache-Control: private, no-store`. Server-generated request IDs accompany responses; no raw password, cookie, CSRF token or submitted identifier is logged. Unexpected internal errors use `500 INTERNAL_ERROR` with generic text. Malformed/oversized (16 KiB) JSON or invalid login fields use `400 INVALID_REQUEST`; secrets/input are not echoed.

| Endpoint | Input / authorization | Success data |
|---|---|---|
| `POST /api/admin/auth/login` | JSON only, `email` and `password` only; password 1–128 characters on login; exact configured Origin or Referer-origin fallback; no existing session required | `{user:{id,role},csrf_token}` and new opaque `lumora_admin` cookie |
| `GET /api/admin/me` | Unexpired/unrevoked session belonging to an active user | `{user:{id,role},csrf_token}`; role reloaded from PostgreSQL |
| `POST /api/admin/auth/logout` | Active session, matching `X-CSRF-Token`, exact Origin/Referer | `{logged_out:true}` and cleared cookie; session revoked atomically with audit |

Wrong password, inactive account and unknown account share the same `401 AUTHENTICATION_REQUIRED` response. Login quotas use atomic DB counters: 20 attempts per socket-source IP and 5 per normalized email in 15 minutes, counting both successful and failed valid attempts. Exceeded quotas return `429 RATE_LIMITED`, `Retry-After: 900`, and no new cookie. HMAC keys hide raw identities. Forged proxy headers do not change the quota source.

Origin/token failures return `403 CSRF_INVALID`; a missing/forged/duplicate/expired/revoked session returns `401 AUTHENTICATION_REQUIRED`. `requireRoles('OWNER')` denies Admin with `403 ACCESS_DENIED` and never relies on a body/client role. Protected unsafe methods are guarded before future Admin modules. No permissive cross-origin credential CORS is added. The current health/unknown-route exception is unchanged; booking sessions and operational APIs are not implemented here. User management is specified below.

### 12.1 Implemented Owner user management (#20)

All routes below require a live OWNER session; POST/PATCH also require JSON, exact Origin/Referer and `X-CSRF-Token`. They return the common envelope and `Cache-Control: private, no-store`. The server rechecks actor authorization inside the serialized database transaction. Admin gets `403 ACCESS_DENIED`; anonymous/revoked/inactive sessions get 401.

| Route | Request | Response data |
|---|---|---|
| `GET /api/admin/users` | `page=1`, `page_size=20` (1–100); page max 1,000,000; unknown/duplicate/invalid parameters rejected | `{items:[user]}` plus `meta.pagination:{page,page_size,total}`; `created_at DESC,id DESC` |
| `POST /api/admin/users` | Exact `{email,role,password}`; role ADMIN/OWNER, normalized unique email, password 8–128 characters without CR/LF | HTTP 201 `{user}`; initially active |
| `PATCH /api/admin/users/:id` | UUID; `version` required plus at least one of `email`, `role`, `is_active`, `password`; unknown fields rejected | `{user}` with incremented version; all target sessions revoked |

`user` is exactly `{id,email,role,is_active,version}`; no password hash, cookie, CSRF or other session fields. Omit password on edits to retain it (empty/null password is invalid). Omitted fields retain their current values; `is_active` must be boolean. There is no delete, customer registration or arbitrary permissions API.

409 codes: `EMAIL_ALREADY_EXISTS`, `USER_VERSION_CONFLICT` (reload before retry), `LAST_ACTIVE_OWNER` (cannot deactivate/demote the last active Owner, including simultaneous commands). Missing user returns `404 NOT_FOUND`; malformed inputs return `400 INVALID_REQUEST`. Edits invalidate sessions even if initiated by the target Owner; the UI must request sign-in again after self-edit. Password hashing precedes the short DB transaction; updates/session revocation/redacted audits commit together. Bootstrap and operator recovery are backend CLI only (README), never HTTP endpoints. The focused UI is `/admin/settings/users`; #21 now supplies sign-in and the protected admin shell, as documented in [ADMIN_SESSION.md](development/ADMIN_SESSION.md). API contracts are unchanged.

### Visual placements (#168)

Owner-only `GET/PATCH /api/admin/media/placements[/:packageId]` reads and saves
ordered asset references. Writes require CSRF and the last observed version.
Use existing `POST /api/admin/media/product` per uploaded file. The Owner editor
can batch several such uploads. `GET /api/admin/media/:id/preview` returns the
private sanitized preview for a website asset. Evidence is never eligible.
Published package offers can include `photos` and `cover`; a published product
can include website hero copy and image. Older public photos stay in use until
the first website layout is saved.
