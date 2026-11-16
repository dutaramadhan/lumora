# Provisional availability API (#30)

Express serves `GET /api/availability?start=2090-11-05&end=2090-11-06&quantity=2`.
Dates are illustrative. The one MVP product is resolved server-side; callers
cannot select another pool or supply operational policy. No authentication,
session or account is needed for this public advisory read.

The availability controller handles HTTP, the service validates/projections, and
the repository reads product publication and approved duration bounds. It calls
the existing #29 allocator's Product-locked READ COMMITTED transaction and reads
configuration after obtaining that lock. A preceding policy withdrawal, maintenance
or booking command is visible before the count is computed. Availability does not
copy eligibility SQL, use a global AVAILABLE flag, or maintain a separate cache.

## Contract

Required query fields are `start`, `end`, `quantity`, each exactly one scalar.
Quantity is the canonical string `1` or `2`; `01`, whitespace, decimals, repeated
values and unknown keys are invalid. Calendar dates use exact `YYYY-MM-DD`,
years 1000–9999 (the existing quote/allocator bounds), with a real end after start.
Shared date validation now serves quote, allocation and availability consistently.
UTC midnight is only used for calendar-day arithmetic, not an approved handoff
instant. Duration must fit the currently published, sealed, Owner-approved
PRODUCTION configuration's min/max; it is not inferred from price/terms text.

Usage only on 5 November sends `[2090-11-05,2090-11-06)`; usage 5–8 November sends
`[2090-11-05,2090-11-09)` (four days). No extra event-date, booking lead-time or
operational-hour policy is invented here.

Success is the standard envelope with `meta.request_id` and data containing only
`start`, `end`, `requested_quantity`, `available_quantity` (nonnegative integer), `can_fulfill`
and literal `is_provisional:true`. Insufficient stock still returns **200**, with
false fulfillability; a later booking attempt enforces 409 atomically. No raw
unit IDs/codes, customer data, booking codes, maintenance reasons, physical
history, policy snapshots or payment data are exposed.

| Outcome                                                                       | HTTP/code                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| Invalid/missing/duplicate dates or invalid configured duration                | 400 INVALID_RENTAL_PERIOD                              |
| Invalid/missing/duplicate quantity or unknown/nested query keys               | 400 INVALID_REQUEST                                    |
| Unpublished/withdrawn product                                                 | 404 NOT_FOUND                                          |
| Missing/withdrawn/synthetic commercial configuration or unapproved scheduling | 503 BUSINESS_CONFIGURATION_REQUIRED                    |
| Unexpected database failure                                                   | 500 INTERNAL_ERROR, redacted; never a fabricated count |

Every response from this router uses `Cache-Control: no-store`. There is no
session/cookie creation and no inventory, idempotency, payment or audit write.
The short Product row lock ends with the transaction and does not hold a unit for
the customer. The count can change immediately afterwards. #32 must independently
lock/recheck at checkout; #34 owns actual UI integration. No browser-side business
logic or second backend is introduced.

## Eligibility and launch gate

The common allocator includes active/serviceable condition, live allocation,
maintenance, physical return/inspection, overdue and configured-turnaround gates.
Unreconciled timed-out holds stay blocking until verified release. Individually
cleared returns do not erase original booked dates or override damaged condition.
See [ALLOCATION.md](ALLOCATION.md) for exact safety and transaction rules.

The production bootstrap creates the allocator **without synthetic scheduling**.
#12 still lacks approved hours/buffer/future-return policy, so the endpoint is
implemented but cannot advertise production inventory yet. It returns 503 when
those gates are reached. It does not enable checkout or change catalog bookability.
Future approved scheduling needs a reviewed adapter with the relevant tests;
changing environment variables or supplying `policy` in the query cannot enable it.

HTTP tests explicitly inject the real allocator with synthetic scheduling into an
isolated test server, backed by a unique disposable PostgreSQL database. They also
use PRODUCTION-labelled synthetic configuration evidence solely to exercise the
commercial gate. No such evidence is inserted into a user's database or exposed
through a fixture endpoint. Production bootstrap has no fixture option, and the
allocator rejects synthetic scheduling in `NODE_ENV=production`.

All future packages still use the same standing pool. Package selection/validation
is deferred to #91's actual contract; arbitrary `package_id` is rejected for now.
There is no accessory stock allocation or implied approval of example packages.

## Rollout and validation

#34 now integrates this API on homepage/product through the shared
[customer availability form](CUSTOMER_AVAILABILITY.md). It performs calendar
normalization and typed response validation, preserves inputs on failures and
removes stale results. The production policy gate and no-hold contract above are
unchanged; frontend controls cannot enable booking.

No new migration is added. Startup now checks #28 reservation/unit/maintenance
tables because the route depends on them; apply the existing reviewed migrations
before rollout (`npm run db:migrate:release --workspace be` in production).
Development `npm run dev --workspace be` already runs predev migration; watch-only
reloads never run migrations. Use the normal migration/restart workflow if an
older local database has not yet applied #28. No reset or rollback is needed.

`npm run test:db --workspace be` includes six HTTP/PostgreSQL tests covering real
0/1/2 counts, requested fulfillability, one/four-day and leap-day dates, strict
query/duration validation, no-hold/privacy headers, policy/publication gates,
maintenance/condition/inspection, Product-lock wait/recheck, withdrawal and DB
failure/redaction/recovery. `npm run check` covers lint/types/unit regressions;
`npm run smoke --workspace be` verifies the compiled route is mounted. Frontend
form interaction is covered by #34's frontend tests; no backend semantics changed.
