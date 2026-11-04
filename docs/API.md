# Lumora — REST API Contract (MVP)

> **Status:** Proposed interface specification derived from the owner-provided PRD, especially §§5–9. The **minimum route names** in §2 are explicitly specified by the PRD. Detailed JSON payloads, supplementary Admin route names, response envelopes and session-lookup handling are **implementation proposals**, not existing endpoints or approved final contracts. Review them in GitHub Issues before development.
>
> **Backend authority:** `be/` Express.js + TypeScript. **Frontend consumer:** `fe/` Next.js + TypeScript. **Business timezone:** `Asia/Jakarta`.

## 1. Interface principles

- All authoritative business APIs are served by Express.js at `/api/*`. A same-origin reverse proxy routes browser requests to the backend; Next.js does not implement a parallel business API.
- Request/response encoding: JSON UTF-8, except uploads and the incoming Midtrans provider webhook as required by provider specification.
- Rental dates are `YYYY-MM-DD` local business dates representing a half-open interval `[start, end)`. All instants use ISO-8601 timestamps with an explicit offset/UTC (`Z`).
- Monetary amounts are **integer Indonesian rupiah** (e.g., `475000`), never floating-point values or formatted currency strings. Display formatting belongs in the frontend.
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

A public booking lookup does **not** mean knowing the URL code alone is sufficient to reveal booking data. Authorize all follow-up booking-specific actions with a protected short-lived scoped context or another verified method. Exact mechanism is a technical design decision.

## 3. Proposed response conventions

The PRD requires stable machine-readable error codes. The following envelopes are **proposed** for consistency:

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
- `401` — proposed `AUTHENTICATION_REQUIRED` for missing/invalid Admin session.
- `403` — `ACCESS_DENIED` or `CSRF_INVALID` for denied protected actions.
- `404` — `NOT_FOUND`; protect customer lookup against account/booking enumeration using a generic response.
- `409` — `INVENTORY_NOT_AVAILABLE`, `INVALID_STATUS_TRANSITION`, proposed `IDEMPOTENCY_KEY_REUSED` for same key/different body.
- `429` — proposed `RATE_LIMITED` on lookup, auth, and abuse-prone endpoints.
- `502/503` — proposed `PAYMENT_PROVIDER_UNAVAILABLE`, for transient provider issues.
- `PAYMENT_EXPIRED` — stable business error from PRD; HTTP status depends on command context (proposed `409`).

Do not expose detailed internal error stacks in public responses. Decide API versioning strategy before broad integration; the PRD specifies the non-versioned `/api/*` route surface for the MVP.

## 4. Public product and availability

### `GET /api/products/:slug`

Example proposed response (illustrative values intentionally omitted):

```json
{
  "data": {
    "slug": "standing-rotary-premium",
    "name": "Standing Rotary Premium",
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

### `GET /api/availability?start=2026-12-12&end=2026-12-13&quantity=2`

Proposed response shape:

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

- `start < end`; owner-configured min/max duration and operational buffer policy apply.
- Request quantity is a positive integer and may not exceed configured sellable inventory (currently 1–2).
- Availability counts concrete units after checking live holds, allocated reservations, maintenance, inactive/damaged condition and physical handoff/inspection restrictions.
- The response is **advisory only**. No row is reserved until checkout's transactional hold succeeds.
- A request exceeding availability must be rejected appropriately; PRD acceptance AC-02 explicitly expects `409` for quantity above current stock in booking attempt.

## 5. Guest checkout and booking lookup

### `POST /api/reservations/checkout`

Required header (proposed): `Idempotency-Key: <unique client-generated opaque key>`.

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
    "address": "Alamat contoh untuk pengujian",
    "preferred_time": "2026-12-12T09:00:00+07:00"
  },
  "payment_choice": "DP",
  "accepted_terms_version": "owner-approved-version"
}
```

`PICKUP` is also supported; delivery requires an address and preferred time. Exact policy identifier, request nesting and allowed event-date validation require contract approval.

Proposed success response:

```json
{
  "data": {
    "reservation_id": "res_example",
    "booking_code": "BOOKING-EXAMPLE",
    "status": "AWAITING_PAYMENT",
    "hold_expires_at": "2026-12-01T07:30:00Z",
    "rental_start": "2026-12-12",
    "rental_end": "2026-12-13",
    "quantity": 1,
    "price": {
      "currency": "IDR",
      "rental_total": null,
      "deposit_expected": null,
      "dp_due": null,
      "remaining_after_initial_payment": null
    },
    "payment": {
      "status": "PENDING",
      "snap_token": "sandbox-token-placeholder",
      "redirect_url": null
    }
  }
}
```

This is illustrative only; pricing fields are `null` because the owner has not approved business rates. A **real successful checkout must contain authoritative integer values** and cannot proceed unless the required settings are approved/configured.

**Backend transaction sequence:** validate request → lock product/allocation domain → recheck inventory/maintenance/physical readiness → assign `quantity` specific units atomically → store hold + immutable price/policy snapshot + request idempotency record → commit → create Snap attempt with expiry aligned to 30-minute hold → return token/redirect. Compensation and reconciliation must safely handle provider creation failure without leaving indefinite holds. Network calls must not hold DB transaction locks open.

### `POST /api/booking/lookup`

Proposed request:

```json
{
  "booking_code": "BOOKING-EXAMPLE",
  "whatsapp": "+6281234567890"
}
```

Proposed return: **one booking only**, with public-safe reservation status, rental period, quantity, scoped unit description, paid/outstanding balances, deposit lifecycle summary, and permitted handoff/payment instructions. Never reveal raw sensitive events, other customer profiles or privileged Admin notes. Failed pairing of code and WhatsApp returns the same generic message regardless of which identifier was wrong. Rate-limit repeated attempts.

**Open technical choice:** whether lookup issues a short-lived, booking-scoped session/token for safe subsequent calls to the final-payment endpoint. The token must not be equivalent to code-only access.

## 6. Final payment, Midtrans and reconciliation

### `POST /api/payments/:reservationId/final`

- Requires verified access to **this** reservation or Admin authorization.
- Backend checks actual net paid rental amount and outstanding balance; never trusts a caller-specified balance.
- Creates a **new** payment attempt and unique Midtrans order ID, never reuses the DP order ID.
- Expiration and payment-method eligibility must honor the approved payment schedule and provider behavior.
- Proposed success data: `{ "payment_id": "...", "order_id": "...", "status": "PENDING", "snap_token": "..." }`.

### `POST /api/webhooks/midtrans`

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

- Check unresolved/overdue `PENDING` provider payments via status API **before** hold release when required by PRD PAY-05.
- Record mismatches and late paid funds for Admin review.
- Make expiry/release idempotent; avoid assuming the browser or provider callback alone is final payment truth.
- Gateway refund initiation is separate from reservation cancellation and must be verified before financial reporting reflects it.

## 7. Proposed Admin endpoint groups

The PRD requires `/api/admin/*` functionality but does **not** specify individual paths below. Treat these route names as a **starting proposal** to confirm during implementation.

| Proposed method/path | Role | Purpose / important rule |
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
| `GET /api/admin/inventory` | Admin, Owner | Unit condition, maintenance and usage history |
| `POST /api/admin/inventory/:unitId/maintenance` | Authorized Admin/Owner | Under booking serialization; reject unsafe overlaps |
| `GET /api/admin/payments` | Admin, Owner | Gateway/manual payment list and outstanding amounts |
| `POST /api/admin/reservations/:id/manual-payments` | Admin, Owner | Record actual amount/method/time/reference/evidence and actor |
| `GET /api/admin/payments/reconciliation` | Admin, Owner | Review mismatch / paid-without-allocation cases |
| `GET /api/admin/deliveries` | Admin, Owner | Upcoming and completed delivery/pickup events |
| `POST /api/admin/reservations/:id/handover` | Admin, Owner | Record real unit-level handoff with recipient/time/evidence |
| `GET /api/admin/returns` | Admin, Owner | Pending and completed per-unit return tasks |
| `POST /api/admin/reservation-units/:id/return` | Admin, Owner | Record unit return and inspection, condition and damage |
| `POST /api/admin/reservations/:id/deposits/collect` | Admin, Owner | Record manual deposit receipt; not rental income |
| `POST /api/admin/reservations/:id/deposits/settle` | Admin, Owner | Track used/refunded movements; do not exceed collected deposit |
| `GET /api/admin/customers` | Role-scoped | Customer profiles/history |
| `GET /api/admin/expenses` | Admin, Owner | Expenses list |
| `POST /api/admin/expenses` | Admin, Owner | New expense and audit record |
| `GET /api/admin/reports/cash-summary` | Owner / explicitly permitted Admin | Actual receipts, expense, outstanding and held deposits |
| `GET /api/admin/settings` | Owner | Owner settings / policies |
| `PATCH /api/admin/settings` | Owner | Approved published business configuration with audit |

**Important:** The Admin API must also support product/content editing, unit damage and repair closure, verified refund workflows and user management per PRD. The exact routes, command separation and authorization matrix belong in their respective implementation issues rather than being prematurely hard-coded here.

## 8. Authorization, CSRF and scope

| Actor | Authentication | Authorization |
|---|---|---|
| Guest | No account for public browse/checkout | Cannot view another booking; rate-limit booking creation and lookup |
| Verified booking customer | Booking code + WhatsApp, then scoped proof/session (proposed) | Only own booking status and permitted final-payment flow |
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

| PRD scenario | API and service proof |
|---|---|
| AC-01–04 | `GET /availability`, `POST /reservations/checkout`, Admin reservation/maintenance commands; DB-backed concurrency tests |
| AC-05–07 | Checkout, Midtrans webhook and reconciliation; invalid signatures, duplicate/out-of-order events, abandoned holds |
| AC-08 | Initial DP, final payment, verified refund, manual payment and audit; computed balances |
| AC-09 | Admin per-unit return/inspection and deposit settlement; damaged unit remains blocked |
| AC-10 | Booking lookup and Admin RBAC/CSRF; no leakage and rate limits |

**Open decisions for related GitHub Issues:** provider-specific signatures/response details and currently supported method expiries; exact booking-scoped access token design; pagination and sorting conventions; Admin status-command routes; upload/storage backend; owner-approved pricing and operations policies; recovery workflow for payments without safe inventory.

No endpoint in this document should be described as implemented until source code, tests and actual runtime behavior confirm it.

## 11. Implemented foundation health endpoint (issue #14)

`GET /api/health` is a technical readiness endpoint implemented by Express, not a booking/availability check. It requires no session and returns no configuration, credentials, customer data or provider details. Responses include `Cache-Control: no-store`.

| HTTP status | JSON | Meaning |
|---|---|---|
| `200` | `{"status":"ready"}` | The HTTP listener is running and a live PostgreSQL readiness query succeeds |
| `503` | `{"status":"not_ready"}` | Startup is not ready or shutdown has begun |

Issue #16 extends this endpoint to PostgreSQL connectivity. Invalid/missing DB configuration or initial connection failure prevents startup; a later database failure returns 503 without disclosing details. This does not prove that domain migrations, provider integrations or business workflows are ready. During shutdown new connections are refused once the listener closes. The 503 response describes requests that can still reach the handler while it is not ready.

Unimplemented routes return `404 {"error":{"code":"NOT_FOUND"}}`. This minimal foundation response does not finalize the proposed business API envelopes in §3; contract decisions remain in #18. No PRD-mandated business endpoint is implemented yet.
