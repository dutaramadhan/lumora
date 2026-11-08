# Private booking access (#33)

Express implements PRD FR-04, FR-11 and AC-10 lookup authentication without a
customer account. This slice reads existing reservations; it does not allocate
inventory, enable checkout, initiate Snap or establish payment truth. Customer
screens are implemented in #36 ([CUSTOMER_BOOKING.md](CUSTOMER_BOOKING.md));
payment commands remain #42.

## HTTP contract

All responses use the common API envelope, `Cache-Control: private, no-store`
and `Vary: Cookie`. Clients must use the same public origin and must not persist
private responses in browser storage or service-worker caches.

| Route                             | Request / authorization                                                                 | Success data                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `POST /api/booking/lookup`        | JSON `{booking_code,whatsapp}` only; exact configured Origin or Referer-origin fallback | Booking projection below, `csrf_token`, `context_expires_at`; new cookie |
| `GET /api/booking/:reservationId` | Live booking cookie; UUID must match its single reservation                             | Same projection and current context metadata                             |
| `POST /api/booking/logout`        | JSON `{}`, live cookie, matching `X-CSRF-Token`, exact Origin/Referer                   | `{logged_out:true}`; cookie cleared and session revoked                  |

Lookup trims the case-sensitive booking code (1–64 ASCII letters, digits,
underscore or hyphen). WhatsApp uses the shared checkout normalizer: strip ASCII
spaces, parentheses and hyphens; convert local `0…`/`62…` to `+62…`; retain valid
international `+…` numbers. This validates syntax, not ownership of a WhatsApp
account. The comparison uses immutable `customer_whatsapp_snapshot` on the
reservation, never a subsequently edited customer profile.

Code alone, malformed/missing phone, wrong phone and unknown code all return
generic `404 NOT_FOUND`, without data or a new cookie. Invalid payload shape,
unknown fields, malformed/oversized JSON (4 KiB) and non-JSON requests return
`400 INVALID_REQUEST`. Invalid Origin/CSRF returns `403 CSRF_INVALID`. A missing,
forged, duplicate, expired or revoked booking cookie returns
`401 AUTHENTICATION_REQUIRED`. With a valid context, another booking ID, an
unknown ID or malformed UUID returns the same `404 NOT_FOUND`.

## Session and throttling

`lumora_booking` is host-only, Path=/, HttpOnly, SameSite=Lax and Secure in
production. Its 32-random-byte opaque token is returned only as a cookie; only
its SHA-256 digest is stored. An independent random CSRF token is returned in
the no-store body. Absolute lifetime is **15 minutes**, without sliding renewal;
this is separate from the inventory hold's 30 minutes. Admin cookies do not
authorize booking access. Successful lookup rotates/revokes the supplied prior
booking token atomically with the new session and redacted audit. Failed lookup
or audit failure preserves the prior session. Logout revocation and audit are
also one transaction. No session token, phone, code or source address is logged.

Atomic PostgreSQL counters enforce **20 attempts per socket source** and
**5 per trimmed booking code** in fixed 15-minute windows, across backend
instances. Successful attempts count too. Exceeding either quota returns
`429 RATE_LIMITED` with `Retry-After: 900`. Domain-separated HMAC keys use
`SESSION_SECRET`; raw source/code values are not stored. Counts saturate at
limit+1, and a blocked source cannot grow additional code buckets. Forwarded
headers are ignored. Shared-proxy source quotas can therefore aggregate clients;
trusted proxy configuration remains deployment work in #67. Retention/cleanup
for sessions and counters remains an explicit operational launch decision;
there is no automatic purge or invented retention policy.

## Safe projection and command boundary

The booking projection contains `reservation_id`, `booking_code`, current
`status`, half-open `rental_start`/`rental_end`, `quantity`, `hold_expires_at`,
`product:{slug}` and original `agreement_price` with `currency:IDR`,
`rental_total`, `dp_due`, `deposit_expected`, `is_original_agreement:true`.
Money remains decimal strings of integer rupiah. The original agreement is not
a live balance. Until financial ledger integration, `financials` explicitly has
`available:false` and `net_paid`, `outstanding`, `deposit_collected`,
`deposit_used`, `deposit_refunded` all `null`. No fake zero/paid status is inferred.
Follow-up #45 retains that legacy placeholder and adds separate `rental_payments`
and `server_time` for the reviewed rental ledger contract. See
[CUSTOMER_PAYMENTS.md](CUSTOMER_PAYMENTS.md); deposits remain unavailable.
The response excludes customer identity/contact/address, notes, policy text,
physical unit IDs, internal events and provider details.

Middleware authenticates the context on every request. Repository reads then
lock the session and recheck expiry/revocation after waiting, before checking
the requested reservation ID. Future scoped mutations must call
`repository.authorize(client, context, reservationId)` inside their own ordered
READ COMMITTED transaction **after acquiring relevant domain locks**. Middleware
alone cannot authorize a later write. Domain payment/inventory invariants still
belong to their services; a booking session is not a payment confirmation.

## Persistence and verification

Migration `202611070001_booking_access.sql` adds `booking_sessions` and
`booking_lookup_limits`, preserving existing agreements, allocations and Admin
auth. Session reservation/token/CSRF/creation/expiry are immutable; revocation
cannot be cleared or rewritten. The database enforces an exact 15-minute
lifetime and finite timestamps. Down refuses populated access/auth/reservation
state or unknown future tables; use forward repair for an active installation.
No credentials or commercial policies are seeded.

The migration wrapper owns its PostgreSQL client and awaits shutdown in `finally`,
on both success and failure. This avoids the library's internal unawaited
`end()` racing database teardown and keeps migration completion deterministic.

`be/test/booking.integration.test.ts` exercises isolated PostgreSQL migration
rollback/replay, normalized snapshot lookup, safe precise DTOs, cross-booking
denial, cookie isolation/rotation, CSRF, expiry after lock waits, atomic quotas
across instances/concurrent attempts, spoofed headers and audit-failure rollback.
It is included in `npm run test:db --workspace be`. Compiled backend smoke checks
anonymous booking access denial and no-store headers. Run the root check and
database/smoke commands documented in README with an isolated test-admin URL.
