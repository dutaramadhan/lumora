# Lumora — System Architecture

> **Status:** Proposed implementation blueprint based on PRD §§3, 5–10. Core stack, same-origin API, PostgreSQL and provider are PRD decisions; module layout, endpoint internals and specific tooling below are suggestions to validate during setup.

## 1. Context and constraints

- Monorepo: `fe/` Next.js App Router + TypeScript and `be/` Express.js + TypeScript **modular monolith**.
- PostgreSQL is the transactional source of truth; **Midtrans Snap** handles rental payment requests, but only verified backend provider status can affect payment truth.
- Only 1 product/2 physical units initially; architecture should maintain correct invariants rather than optimize for high throughput prematurely.
- Same public origin: `/` to Next.js and `/api/*` to Express.js via reverse proxy. Avoid duplicate business APIs in Next.js.
- Deposit collection/refunds are **manual**; all money in integer rupiah.

## 2. Logical system map

```mermaid
flowchart TD
  C[Customer browser] --> RP[HTTPS reverse proxy / one public origin]
  A[Admin / owner browser] --> RP
  RP --> FE[Next.js in fe/]
  RP --> API[Express.js in be/ - /api]
  FE -->|API requests, credentials where appropriate| API
  API --> PG[(PostgreSQL)]
  API --> MT[Midtrans Snap API / status]
  MT -->|Verified webhook over HTTPS| API
  API -->|Private originals / approved previews - bytea| PG
  JOB[Periodic reconciliation / hold cleanup] --> API
```

The job runner must share application service logic and idempotency conventions. Image storage now uses bounded PostgreSQL binary objects (#24); job scheduling remains an open implementation choice. PRD does not mandate a provider.

## 3. Suggested directory organization

```text
lumora/
├── fe/
│   ├── src/app/                   # Next.js pages/layouts, including /admin
│   ├── src/components/            # Shared UI
│   ├── src/features/              # Product, booking, admin screen logic
│   ├── src/lib/api/               # Typed HTTP client
│   └── public/                    # Approved static assets
├── be/
│   ├── src/app.ts                 # Express setup
│   ├── src/server.ts              # Entrypoint
│   ├── src/config/
│   ├── src/modules/
│   │   ├── auth/ catalog/ inventory/ availability/
│   │   ├── reservations/ payments/ operations/
│   │   └── finance/ reports/
│   ├── src/shared/                # Error, validation, logging, audit
│   ├── src/jobs/                  # Reconciliation and hold expiry
│   └── migrations/                # Exact location depends on DB tooling
├── docs/
├── AGENTS.md
└── README.md
```

Folders are **targets**, not evidence that application code already exists. `be/` uses layered `route → controller → service → repository` only when separation meaningfully aids testing; avoid arbitrary extra abstractions.

### 3.1 Foundation tooling decision (issue #13)

- Use a private npm workspace root with separate private `fe/` and `be/` packages and one root lockfile. Workspace manifests reserve the application boundaries; their frameworks are initialized independently in #15 and #14.
- Pin Node.js 22.23.1 and npm 10.9.8 to the verified development toolchain. Node 22 is [Maintenance LTS until 30 April 2027](https://github.com/nodejs/Release#release-schedule); upgrade the runtime pins together before support ends. `.npmrc` enforces the engines and exact dependency saves.
- Share ESLint flat configuration, Prettier formatting and strict TypeScript defaults. FE and BE choose module/framework settings in their own initialization issues; the shared base does not mandate browser module resolution for Express.
- Use Node's built-in test runner for tooling and initial backend tests. Root commands run the root checks and any workspace typecheck/test scripts that exist. The empty workspace manifests intentionally have no application checks yet; #14/#15 must add them, #16 adds PostgreSQL-backed integration tests and #17 adds CI.
- `.env.example` provides empty secrets and sandbox configuration names only. Application initialization owns actual validated environment loading. Provider/DB/session credentials remain backend-only; `NEXT_PUBLIC_*` values must be safe to expose.

### 3.2 Implemented backend foundation (issue #14)

- `be/` runs pinned Express 5 with TypeScript/ES modules, a strict NodeNext config and separate source build (`dist/`) versus source/test typecheck. `app.ts` constructs HTTP routing without starting listeners or reading environment variables; `server.ts` is the process entrypoint.
- `config/environment.ts` validates required `PORT`, optional `HOST`, `NODE_ENV`, shutdown deadline and the fixed business timezone before binding. Native Node env-file loading reads root `.env` for dev/start without overriding process values. DB/auth/provider modules add their own required config in their issues; the foundation does not connect those resources or log environment values.
- `/api/health` has a thin controller over a lifecycle-state service, with no persistence/repository abstraction. It exposes only readiness and no-store cache headers. Ready means the HTTP foundation listener is started, not that an unimplemented database or business workflow is healthy. #16 must extend readiness and connect its resource cleanup when PostgreSQL exists.
- `lifecycle.ts` returns an idempotent shutdown function: mark not ready, stop accepting connections, drain HTTP and await resource cleanup. A configurable deadline forces lingering HTTP connections closed and rejects failed/stalled shutdown; the entrypoint exits nonzero on failure. SIGINT/SIGTERM invoke this path following [Express shutdown guidance](https://expressjs.com/en/advanced/healthcheck-graceful-shutdown/).
- Only the health domain is implemented. `src/modules/README.md` defines where future domain controllers/services/repositories belong; no business endpoints, auth, allocation, payments or migrations are scaffolded as working features.

### 3.3 Implemented frontend foundation (issue #15)

- `fe/` uses pinned Next.js 16 App Router/React 19 and extends the shared strict TypeScript base with browser libraries, bundler resolution and generated route types. `next typegen` runs before typecheck so a fresh checkout does not depend on cached `.next` files.
- #27 replaces the public placeholder with non-indexable customer catalog/legal presentation (see below). #21 now provides the admin sign-in/session/navigation shell; operational domain screens remain in their owning issues. Next's static rendering is presentation only; no Route Handler or Server Action owns business behavior.
- `lib/api/client.ts` is a browser same-origin `/api/*` GET transport with an explicit caller-supplied response decoder. It disables caching and redirects, preserves browser same-origin credential handling and exposes HTTP failure status without leaking response bodies. Mutations/CSRF and concrete business DTOs remain in their scoped issues.
- #27 customer pages now read the public catalog API in the browser; the original #15 placeholder made no business requests. #21 adds an opt-in development-only loopback API rewrite; production has no such rewrite. The public-origin reverse proxy continues to own `/api/*` routing to Express; two separately running dev servers do not implement that proxy by themselves. Backend secrets remain outside frontend env files and `NEXT_PUBLIC_*` bundles.
- Customer/admin shell HTTP smoke tests run against both actual Next production and development servers; API-client tests cover invalid response and failure paths. Interactive UI/browser accessibility coverage will grow with #22/#27 and release QA. Monorepo tracing and Turbopack use the same normalized workspace root.

## 4. Responsibility boundaries

**Unit returns #54:** [Unit returns](development/UNIT_RETURNS.md) applies receipt, inspection and repair under the shared Product lock. Clearance feeds the allocator and new reviewed damage amounts feed the deposit settlement check.

**Fulfillment #52:** Express `operations/fulfillment` supplies private list/detail plus explicit prepare/ready/handover commands. Shared `AllocationTransaction.assertHandoff` validates the current concrete assignment, full-period serviceability/collisions and prior physical clearance without future-unreturned allowances or replacement stock. Shared payment/deposit gates require net verified snapshot DP and actual held liability, including chronological proof. Status, per-unit actual recipient/time/evidence, immutable history, version and idempotent receipt commit under Product-first locks and redacted audit; no external provider call or money transfer occurs. [FULFILLMENT.md](development/FULFILLMENT.md) records Owner pickup shortcuts/DP decisions and remaining #12 window/buffer gates, local synthetic isolation, migration rollout and integration. The [fulfillment workspace #53](development/FULFILLMENT_UI.md) loads operational and financial projections only after client session verification and submits versioned commands through the same-origin Express API.

**Deposit/damage finance #55:** Express `finance/deposit` separates manual deposit liabilities, noncash damage use, manual refunds and direct damage receipts from rental payments. Product-first authorization/reservation/unit/deposit locks, immutable idempotent command results and SQL caps commit financial evidence/audit atomically. After-inspection assessment requires every assigned unit's sealed return_items fact; #54 owns that physical writer, not this finance controller. No provider call, new price policy, booking confirmation or inventory clearance is introduced. [DEPOSITS.md](development/DEPOSITS.md) documents contracts, migration-before-startup, original-receipt/current-state separation, privacy and unresolved #12 cancellation policy.

**Inventory workspace #51:** [INVENTORY_UI.md](development/INVENTORY_UI.md) describes client-only authenticated unit state, cross-month current/next summary, paginated histories, reviewed condition/maintenance commands and private photo upload/attachment. Express adds narrowly scoped summary/photo relations under the existing Product-first allocator/actor/session boundary; immutable photo evidence, unit version and audit commit together. No frontend availability/repair/financial authority, private SSR data, public unit images or browser storage is added. Unknown command outcomes preserve an in-memory body/key for explicit retry. Migration precedes startup; #12 production scheduling and #54 inspection/repair remain authoritative gates.

**Customer catalog (#27):** Static page metadata plus client presentation at home/product/legal routes consume only the same-origin public Express product read, with omitted credentials, no-store/abort/deadline and explicit DTO/media/version projection. Public photos use unoptimized same-origin previews; browser formatting preserves integer money and never computes authoritative quotes. Accessible mobile navigation/gallery and recoverable unknown/error states are presentation only. Official contact and unapproved legal/commercial values remain unavailable; root noindex and disabled booking stay in place until owner/launch and dependent booking work. [PUBLIC_CATALOG.md](development/PUBLIC_CATALOG.md) defines source/test boundaries; no Next business handler, backend schema or fabricated commercial data is introduced.

**Owner editor (#26):** Client screens at `/admin/products` and `/admin/settings` consume the existing Express catalog/media/configuration APIs inside the verified admin shell. Typed DTO projection keeps money as strings and media scoped to PRODUCT; binary uploads reuse same-origin/CSRF transport. Private images use abortable Blob fetches and unoptimized local previews with URL cleanup. Draft save and explicit approval are separate, with dirty/version/conflict/recovery states and no automatic command replay. Express preserves all snapshot, inventory, payment and permission authority. [OWNER_EDITOR.md](development/OWNER_EDITOR.md) defines behavior, test boundaries and remaining DESIGN proposals; no BE schema or business rule is added.

**Business configuration/quote (#25):** Catalog's business-config controller/service/repository stores sealed configuration revisions, BIGINT duration rates/region fees/deposit, immutable approvals and private reasoned adjustment snapshots. Product-first transactions recheck current Owner/session/version and commit redacted audit atomically. Server-side BigInt quote calculation uses explicit exact-duration per-unit rates and per-order delivery, ceil percentage DP and separate expected deposit; public callers cannot set prices/adjustments. Synthetic or incomplete/unapproved versions cannot supply public commercial data. Catalog exposes approved PRODUCTION policy/terms versions and readiness; checkout remains false pending allocation/payment/operational gates. Future checkout must re-read policy under Product lock, validate terms and persist a recomputed immutable snapshot (#28/#32), never trust a client quote. [BUSINESS_CONFIG.md](development/BUSINESS_CONFIG.md) documents bounds, routes, tests and remaining owner gates; no actual booking/payment path or commercial seed is added.

**Catalog foundation (#23):** Express now wires `catalog` controller/service/repository boundaries for the one public published-product GET and Owner-only editor/read/draft/publish/withdraw commands. Startup checks catalog schema before listening. Service validation owns content/approval/version rules; PostgreSQL operations serialize on the existing product-first locking protocol, recheck actor/session and preserve append-only content/approval evidence with atomic audit. Physical units are stable inactive/unassessed seed identities, not proof of date availability or inspected readiness. Media is extended below by #24; pricing/config #25, inventory/allocation #29/#31 and UI #26/#27 remain their own slices; no provider call, allocation, payment or Next business authority is added. API §4/DATABASE §9 document exact boundaries.

**Admin shell/session presentation (#21):** [ADMIN_SESSION.md](development/ADMIN_SESSION.md) records the protected client presentation boundary, typed auth/CSRF transport, role-scoped responsive navigation, lifecycle privacy shield, stale-response guard, logout recovery and token-free cross-tab invalidation. Server/RSC payloads contain no private records; authenticated clients fetch them after verification. The optional development rewrite accepts only an explicit loopback HTTP origin and is disabled in production. Real deployment routing remains #67; no Next business authority is introduced.

**Accessible frontend primitives (#22):** `fe/src/components/ui/` holds small native button/field/dialog/status components used by user access. Tokens implement DESIGN's proposal for review; fonts use browser/OS fallbacks. Confirmation, labels, field errors, keyboard focus and loading/empty/error presentation stay in the frontend; API clients and Express commands retain authority. `docs/development/UI_PRIMITIVES.md` records use and limitations. Frontend CI adds pinned Playwright/Chromium interaction checks against a production build with deterministic API responses, alongside HTTP smoke. These do not replace PostgreSQL tests or full release QA.

**Admin auth implementation (#19):** The backend now wires a controller/service/repository auth module for password login, me, logout and shared role/CSRF guards. Startup validates external origin/secret and auth schema presence; production requires an HTTPS public origin and Secure cookies. Argon2id hashing happens outside short DB transactions; session creation rechecks current user/password under a row lock. Opaque session IDs are hashed in PostgreSQL, expire after eight hours and reload live role/active state. Quotas are DB-backed HMAC-keyed counters, not an in-memory limiter. Existing auth audit changes are atomic with sessions/bootstrap. The backend trusts the direct socket source, never arbitrary forwarded IP/Host data; explicit proxy trust remains deployment work. README/API §12 document the CLI and implemented endpoints. No customer account, booking session, owner settings/user-management endpoint or login UI is introduced by this issue.

**Database foundation update (#16/#78):** The implemented entrypoint requires a validated `DATABASE_URL`, verifies connectivity before binding, and injects a live DB readiness check plus idempotent pool cleanup into the existing lifecycle. `/api/health` fails closed on database unavailability and never returns connection details. The generic HTTP lifecycle remains independently testable without a real DB; the production entrypoint always wires the pool. Driver connections are bounded, UTC/ISO configured and use pool-scoped precision-preserving scalar parsers. SQL migrations use `node-pg-migrate` with explicit `public.schema_migrations` history and a `lumora` application schema. The npm development command now runs a development-only, configuration-validating `predev` migration before watch begins; watch reloads restart only the server. The server entrypoint itself never migrates. Production uses a separately invoked compiled migration CLI before rollout; ordinary production startup requires the implemented schema and performs no DDL. The earlier #14 listener-only readiness description is superseded by this update. See DATABASE §8/README for recovery, artifact packaging and test isolation details. Domain persistence remains in its respective issues.

| FE (presentation) | BE (business authority) |
|---|---|
| Indonesian responsive pages, forms, status presentation | Availability, transactional unit allocation, holds, pricing and snapshots |
| Display server response/validation | Reservation/payment/deposit state transitions and authorization |
| Call Snap with backend-issued token/redirect | Create Snap transaction; keep secret server-side; verify provider events |
| Display API-driven dashboard | Role checks, audit, finance aggregation and report queries |

Next.js route handlers/Server Actions **must not duplicate** Express business rules.

## 5. Booking allocation algorithm — critical

**Guest checkout #32:** [CHECKOUT.md](development/CHECKOUT.md) adds the guest validation/hold engine on the shared allocator with locked current-policy quote, durable normalized request fingerprint, atomic snapshot/unit/audit persistence and immutable creation-receipt replay. It does not overwrite profiles or infer current booking/payment state from receipt replay. Bootstrap exposes a fail-closed route until provider/scheduling integration (#39/#12); no network call, fake Snap token or Next backend is introduced.

**Inventory commands #31:** [INVENTORY.md](development/INVENTORY.md) implements private condition/active and maintenance commands/history using #29's Product boundary, fresh session/role/conflict checks and atomic reason/event/audit/idempotency result. These writers cannot invalidate live allocations, clear inspection or close repair. Maintenance creation remains gated by #12; the Admin workspace and repair lifecycle remain #51/#54.

**Customer form #34:** [CUSTOMER_AVAILABILITY.md](development/CUSTOMER_AVAILABILITY.md) adds a shared client component and typed same-origin transport for homepage/product advisory checks. The browser normalizes inclusive usage calendar inputs only; sequence/abort guards prevent stale results and no browser price, allocation or payment authority is introduced. Express #30/#29 remains authoritative and #12 still blocks unapproved operational scheduling. Checkout integration remains separate.

**Provisional read #30:** Express's [availability module](development/AVAILABILITY.md) uses the same #29 Product transaction and eligibility query, verifies published production configuration under that lock and projects only advisory counts. It creates no hold or session. Bootstrap exposes the route but keeps unresolved #12 scheduling fail-closed; counts are exercised only by explicit isolated synthetic test wiring until reviewed approval integration exists. Checkout must still revalidate independently.

**Implemented core #29:** [ALLOCATION.md](development/ALLOCATION.md) documents the internal inventory service/repository, Product-first transaction boundary, fresh eligibility and deterministic all-or-nothing assignments. Future public/Admin/maintenance/reschedule commands share it. No booking/availability endpoint is enabled by this change; operational approval #12 still gates production and only explicit synthetic fixtures exercise scheduling. The algorithm below remains the integration target for later command/payment issues.

Rental date intervals are `DATE` fields, interpreted in `Asia/Jakarta` as `[start,end)`. A conflict exists when `new_start < old_end AND new_end > old_start` for allocation states that still hold inventory.

Suggested transactional flow:

1. Validate request and approved business parameters (duration, area, fulfillment, positive integer quantity).
2. Begin PostgreSQL transaction. Acquire a **row-level lock on the Product** (`SELECT ... FOR UPDATE`) or equivalent serialized per-product lock. Make *every* write path (public checkout, Admin booking, maintenance and safe rescheduling) follow the same lock order.
3. Recheck conflicting active allocations, maintenance blocks, unit active/condition flags and return/inspection holds. Expired holds no longer block, but reconcile provider status before irreversible cleanup as required by PAY-05.
4. Choose `quantity` eligible `InventoryUnit` records deterministically. If count insufficient, rollback with `409 INVENTORY_NOT_AVAILABLE`—no partial allocation.
5. Insert reservation, **one reservation-unit row per selected physical unit**, pricing snapshot, and `hold_expires_at = now + 30 minutes`. Commit.
6. Outside this transaction, request Midtrans Snap. Persist its payment attempt. On failure, safely expire/release the hold if still eligible, using idempotent compensation and/or cleanup job.
7. Before payment-driven confirmation, lock/revalidate reservation and allocation. If no longer safe, record money and `PAID_NEEDS_REVIEW`; never allocate a replacement unit automatically.

**Important concurrency note:** locking only `Reservation` rows is insufficient if different request paths can simultaneously create conflicting rows. A shared per-product serialization protocol plus database constraints/indexes is required. For expanded scale, a PostgreSQL exclusion constraint on **materialized blocking intervals** can add stronger defense; do not claim an ordinary `CHECK` or `UNIQUE` constraint alone prevents interval overlap.

### Physical handoff gate

Scheduled rental end may have passed while the item is still out or awaiting inspection. Model return inspection status **per unit** and block a new handoff until the physical unit is cleared. A reservation with two units may have one cleared and another unresolved.

**Open business decision:** exact handoff/return hours and buffer are unspecified. Do not claim adjacent-day availability is physically fulfillable until owner approves operational buffer rules.

## 6. Pricing and snapshot

Package offers (#91) are revisions of offers for the existing Product, with
Owner approval, archive and an advisory v2 quote. Checkout (#140) revalidates
the selection under the existing Product lock and uses the shared allocator.
The hold, immutable v2 agreement and checkout key commit together before
provider calls. See the
[package and quote contract](development/RENTAL_PACKAGES.md). Daily packages (#166) multiply one approved daily amount by the rental length and quantity inside the same quote service. Their description is part of the immutable checkout snapshot. Older revisions retain exact-duration pricing.

**Admin reservation presentation #50:** [UI/contract verification](development/ADMIN_RESERVATION_UI.md)
adds authenticated client list/detail/calendar and command forms. Generic Server
Components render no private records. Shared session-generation and scoped abort
guards prevent stale identity/route responses, while unknown writes retain their
immutable body/key for explicit retry. Browser date/BigInt formatting is display
normalization only; all allocation, snapshots, price, permission and financial
decisions stay in Express. Native controls/dialogs and inline Tailwind preserve
the existing privacy shield without a second backend or mutation authority.

**Operational read models #49:** [reservation/calendar/dashboard queries](development/OPERATIONAL_QUERIES.md)
use fresh scoped authority and a REPEATABLE READ snapshot across current status,
units, original agreements, payment views and normalized history. They neither
lock/allocate stock nor invoke providers. Provisional dashboard stock reuses the
same eligibility SQL and extracted scheduling validator as the allocator; normal
production policy gates stay intact. Calendar schedules and physical evidence
are distinct. Monthly cash aggregates follow actual receipt/refund instants in
Jakarta and exclude deposit expectations; unfinished deposit/operation ledgers
are unavailable. Full Owner reports remain separately scoped; no second backend
or browser business authority is introduced.

**Admin commands #48:** [manual reservations/date edits/cancellation](development/ADMIN_RESERVATIONS.md)
reuse the Product-first allocator and checkout snapshot writer. Fresh authority,
actor-scoped command replay, reservation version and physical-history checks
precede mutations. Creation holds units without creating money; Owner-only unpaid
approval uses the original-held-set confirmation path. `cancelFuture` releases
eligible pre-handoff stock atomically and never refunds. Rescheduling preserves
all original agreements and money; only explicit non-production same-duration
fixtures run until commercial amendment policy #12 is approved. Event, command
receipt and redacted activity audit commit with the mutation; failures roll back
the complete command. Operational reads/UI are separate #49/#50.

Backend derives `subtotal + delivery + approved adjustments = rental_total`. Default `dp_amount = ceil(rental_total * 50 / 100)` until owner changes approved setting. `remaining = rental_total - net rental payments`. `expected_deposit` is shown separately and not added to rental revenues. Persist a full price/policy snapshot at booking time, so later owner edits do not rewrite past agreements.

## 7. Payment integration and reconciliation

**Admin payments (#46):** [ADMIN_PAYMENTS.md](development/ADMIN_PAYMENTS.md)
adds authenticated client ledger/receipt/refund/review presentation. A thin Express
read controller/repository provides operational snapshot reads, filter-bound keyset
cursors and bounded normalized history from existing ledgers. Mutations reuse
#43/#44 with CSRF, explicit approval, preserved uncertain command identity and no
automatic replay. Backend authority, privacy, exact money and separate deposit/
production-policy boundaries remain.

**Local sandbox fixture (#114):** [LOCAL_SANDBOX.md](development/LOCAL_SANDBOX.md)
defines explicit development/loopback/sandbox-credential and marked-database gates.
Only this opt-in bootstrap shares a synthetic allocator across availability,
checkout, notifications, reconciliation and Admin commands. Normal bootstrap is
unchanged and production refuses the fixture. A scoped CLI Status GET reuses the
payment verifier when localhost cannot receive public webhooks. No force-paid API,
alternate allocator, production policy or new provider is introduced.

**Customer payments (#45):** [CUSTOMER_PAYMENTS.md](development/CUSTOMER_PAYMENTS.md)
integrates validated Snap Redirect into checkout and scoped booking/final-payment
UI. Return hints never authorize paid state; lifecycle return refreshes the protected
backend projection. Booking adds one-snapshot redacted rental aggregates/attempts,
preserving legacy unknown deposit fields. Current checkout time travels in a
header so immutable creation replay stays stable. The adapter's fixed configured
booking finish URL carries no payment authority. Keys/capabilities remain in
memory; privacy and production policy gates remain.

**Review resolution (#44):** [PAYMENT_REVIEW.md](development/PAYMENT_REVIEW.md)
adds Owner-only case queries and audited full-refund/same-agreement rebooking
outcomes. Service/repository reuse existing exact financial aggregates, bounded
provider GET outside locks, complete-history optimistic tokens and Product-first
shared allocation. Append-only outcomes retain original receipt/refund and unit
evidence, with reopening on later changes. Rebooking preserves original agreement
and scheduling gates; refund closure neither releases stock nor sends money. UI
remains #46.

**Manual finance (#43):** [MANUAL_FINANCE.md](development/MANUAL_FINANCE.md) reuses
Product-first allocation and receipt/refund ledgers for authenticated staff commands.
Manual confirmation never bypasses unit safety. Owner refund approval reserves
budget, then explicit verification changes balances; provider Status I/O runs
outside locks and is followed by fresh authorization. No automatic disbursement,
cancellation-driven refund or inventory mutation is introduced by refund commands.

**Final balance (#42):** [FINAL_PAYMENTS.md](development/FINAL_PAYMENTS.md) adds a
session/CSRF-scoped command, exact current-ledger amount and immutable financial
basis before unlocked once-only Snap dispatch. Verified final receipts affect only
money, not reservation/allocation. Unknown capabilities block replacements; the
initial-hold worker is unchanged. Approved final scheduling remains #12.

**Verified notifications (#40):** [MIDTRANS_NOTIFICATIONS.md](development/MIDTRANS_NOTIFICATIONS.md)
implements signature plus authoritative sandbox status retrieval outside locks,
then event dedup, exact receipts and atomic same-unit confirmation through the
shared allocator. Unsafe/late funds and reversal/refund signals enter review
without reassignment, refund or release. Missing scheduling prevents confirmation;
#41 owns unattended reconciliation/release. No schema or production provider is added.

1. Snapshot+hold safely committed.
2. Create unique `Payment` attempt and Midtrans order ID (DP or full); provider secret resides in backend.
3. Expose Snap token/redirect to FE, never server key.
4. Receive webhook; authenticate via provider signature and/or fetch authoritative status; validate merchant, amount/order/transaction and fraud state.
5. Under DB transaction, record deduplicated `PaymentEvent`, update payment monotonically, recalculate aggregate net paid, confirm reservation only when allocation remains valid.
6. If notification is delayed or repeated, respond idempotently; if valid funds but unsafe allocation, queue admin review.
7. Scheduled reconciliation checks unresolved payments before hold release; refund is a separate verified action, never implied by cancellation.

Do **not** keep a database lock open across Midtrans network calls. Align Snap expiry and hold window; provider methods not supporting the agreed window must not be enabled pending policy.

**Worker (#41):** [PAYMENT_RECONCILIATION.md](development/PAYMENT_RECONCILIATION.md)
adds a sequential bootstrap loop coordinated across instances by durable leases.
It shares #40 verification and allocator release, performs all network I/O outside
locks and fences stale completion. Bounded failures enter visible review; no
provider outage/404 alone releases stock. Shutdown aborts worker requests before
pool close; scheduling approval and production access remain separate.

## 8. Identity, permissions and privacy

**Media implementation (#24):** `media` controllers/services/repository store bounded immutable originals and derived WebP previews in PostgreSQL `bytea`, keeping binary data/approval/audit atomic within one backup workflow. Sharp validates/decode-limits raster input and strips preview metadata outside DB locks. PRODUCT/EVIDENCE scope is immutable; authenticated roles retrieve originals, while public reads require explicit Owner approval and a published product and return only derived previews. Product-first transactions recheck live authority/session/version before approval/replacement/soft archive. Evidence, approvals and references are retained; legal retention remains #12/#65, production capacity/backup/restore #67. [MEDIA.md](development/MEDIA.md) defines limits, routes and tests; domain attachment workflows remain with their owning issues.

- Customer: no account. Booking status via code and normalized WhatsApp, generic mismatch message, lookup attempt throttling. Consider scoped short-lived lookup authorization after successful verification (suggested).
- Admin/Owner: account login and backend-owned secure session with `HttpOnly`, `Secure` in production and appropriately configured `SameSite`. Protect authenticated state-changing routes against CSRF.
- Roles validated in BE on every protected command, including read access to finance/customer information.
- Passwords hashed with modern password-hashing library; validate all input; bounded uploads and sensitive logs; TLS everywhere public.
- Activity logs preserve who/what/when and meaningful before/after fields for high-impact actions.

## 9. Operational finance

Payments and deposits are separate ledgers/models. Derive paid rental receipts **net of verified refunds**, damage receipts where applicable, expenses, outstanding balances and held deposit liability. Report `operational cash surplus`; do not label it audited profit or accrual income. Use immutable movement/audit records wherever feasible.

## 10. Deployment and observability

- Separate development/sandbox and production DBs and Midtrans credentials.
- Reverse proxy sends `/api/*` to `be/` and app traffic to `fe/` on one origin.
- Health check, structured JSON logs with booking/order correlation, provider timeouts, rate limits, task failure alerts and audit search.
- Production secrets via environment/secret manager, not Git. Backup database routinely and **test restore before go-live**.
- Image storage is PostgreSQL bytea (#24); container host and job scheduler remain scoped implementation choices. The implemented database foundation uses `pg`/SQL migrations (no ORM), while CI is defined below; these technical selections do not change product rules.

The [deployment and recovery runbook](development/DEPLOYMENT_RECOVERY.md)
provides a Caddy configuration, reconciliation health signals, release and
rollback steps, and a reproducible PostgreSQL restore drill (#67).

The Node server and Vercel entry point share the Express application bootstrap
and all domain routes. The Node server owns the listener, graceful shutdown and
persistent payment reconciliation worker. Vercel owns the HTTP listener for the
exported app and requires a scheduled job for reconciliation before payment
launch. Both paths use the same separately applied PostgreSQL migrations.
[Hosted deployment guide](development/HOSTED_DEPLOYMENT.md)

### 10.1 Implemented CI (issue #17)

GitHub Actions runs `.github/workflows/ci.yml` on PRs, main pushes and manual dispatch. Separate Ubuntu jobs perform clean pinned-toolchain installs for quality checks, frontend build/dev-production smoke, and PostgreSQL integration/backend build-smoke. PostgreSQL 17.9 is a healthy-waited, disposable loopback service; tests use only a synthetic test-admin URI and their existing unique-database harness. No application/production secrets or deployment authority are supplied.

Action dependencies are pinned by commit SHA, token permissions are contents-read only, checkout credentials are not persisted, job deadlines are bounded and superseded runs are cancelled. The workflow does not use privileged pull_request_target execution, suppress failed tests, deploy, or mutate branch protections. README lists the stable check names and mandatory pre-merge review/green-check practice. Actual required-check/review enforcement remains a repository-rule configuration, not something this workflow claims to configure. CI coverage grows with future implemented domain tests rather than claiming the full MVP is already verified.

## 11. Decisions / risks to resolve

**Reservation persistence (#28):** PostgreSQL now stores bounded customers and booking agreements, same-product unit/maintenance links, independent physical phases and immutable idempotency references. Deferred per-reservation checks enforce unit cardinality and atomic terminal release; they do not replace the product-first transaction/overlap service in #29. #32/#33 still own command/replay and private lookup behavior. No reservation/payment API, generic CRUD, package inventory or new backend is introduced. [RESERVATION_PERSISTENCE.md](development/RESERVATION_PERSISTENCE.md) documents the writer/rollback contract and remaining boundaries.

**Owner user access (#20):** Express auth now includes focused user controller/service/repository boundaries for listing, creating and editing ADMIN/OWNER access. The repository serializes access commands with the bootstrap lock, rechecks the acting Owner's live authorization, preserves a last active Owner and atomically writes versioned changes, session revocation and redacted audit. Argon2 hashing is outside locks. An explicitly confirmed, stdin-only operator CLI recovers existing Owners; there is no HTTP recovery endpoint. The Next `/admin/settings/users` screen consumes these APIs and uses an in-memory CSRF context, native responsive controls and role/error/loading states. Its static HTML contains no private records. Admin shell/sign-in (#21) and shared primitives (#22) now compose this screen; the screen introduces no Next business handlers.

[Issue #18 technical baseline](development/decisions/0018-mvp-contracts.md) selects response/scalar/session/pagination/command, snapshot/refund and lock/reconciliation contracts without implementing domain features. It explicitly separates future-date allocation from physical handoff and lists blocked owner scheduling, expiry-outage and pickup-transition decisions. Notes are optional per the owner's 4 November 2026 clarification, synchronized in PRD FR-03. The remaining items below are not silently resolved by technical defaults.

1. Exact rental duration, owner-approved pricing/deposit/delivery area and policy.
2. End-date reuse versus prep/transport buffer and handoff windows.
3. Admin cancellation/refund approval rules and outstanding balance deadline.
4. Provider payment methods whose expiry does not align with 30-minute hold.
5. Whether an inspection-cleared unit can be allocated for a future booking while physically held for an ongoing prior rent (must satisfy handoff safety).
6. API schema generation and scheduler implementation remain technical selections; storage and migration tooling are selected in #24 and #16/#78.

### Frontend presentation tooling (#87, preparatory slice)

At the Owner's request, frontend styling uses Tailwind CSS 4 through Next.js's PostCSS pipeline. Utilities live directly in JSX, with small local maps for component variants and a shared input/select treatment. Companion `styles.ts` maps from the first migration are removed; repeated customer CTA/section treatments use focused components. `globals.css` owns shared theme tokens and base defaults. Preflight is omitted to preserve native defaults. No business logic moves into Next.js and no API/schema contracts change. The broader visual redesign and Owner review in #87 remain pending. Configuration and conventions: [STYLING.md](development/STYLING.md).

## 12. Related docs

**Sandbox Snap initiation (#39):** Checkout can compose an initial-payment hook
inside its existing Product transaction, then claim a durable once-only dispatch
and call the fixed sandbox provider after commit. Finalization rechecks the
reservation and persists a private cached session/audit, or tracks uncertainty
for #40/#41. Provider I/O never holds inventory/money locks. Bootstrap may load
sandbox credentials but has no synthetic scheduling path; no payment/stock truth
comes from the browser. [MIDTRANS_SNAP.md](development/MIDTRANS_SNAP.md) defines contracts,
recovery/activation boundaries and the explicit real-sandbox smoke command.

**Payment persistence (#38):** The payments data boundary adds durable attempts,
bounded normalized events, a separate verified-refund ledger and exact internal
summary reads. Database guards preserve identities/evidence, prevent paid-state
regression and serialize refund caps. Future command services must provide
authorization, authoritative verification and atomic audit in the documented
Reservation→Payment order, entering Product first if inventory is involved.
No provider call, route, public balance or stock transition is introduced.
See [PAYMENT_PERSISTENCE.md](development/PAYMENT_PERSISTENCE.md).

**Contention proof (#37):** Separate Node workers mount real checkout/Admin
inventory routers with independent pools in a disposable database. A held
Product gate and observed PostgreSQL wait graph prove actual overlapping lock
waits before release; committed-state assertions prove one winner, atomic
quantity two and same-key replay. No runtime/schema/production gate changes.
See [INVENTORY_CONTENTION.md](development/INVENTORY_CONTENTION.md) for the eligibility matrix
and explicit synthetic scheduling/manual-endpoint boundaries.

**Customer booking status (#36):** Next booking pages consume Express lookup/read/
logout with strict code/ID projection checks. Memory-only view/scope state, an
independent CSS privacy shield, stale-response cancellation, expiry and cross-tab
invalidation prevent unverified restoration. Dynamic no-store/noindex pages add
no business handlers. Stage guidance is not an event ledger; financial/review
state remains unavailable under the current #33 contract. See
[CUSTOMER_BOOKING.md](development/CUSTOMER_BOOKING.md) for lifecycle and verification.

**Guest checkout UI (#35):** Next `/checkout` consumes published catalog terms,
Express quote and creation-only checkout contracts. The browser owns form state,
stale-response prevention and explicit same-key retry UX; Express still owns
prices, allocations, consent validation and payment truth. Payload/key remain in
memory and uncertain outcomes lock edits until explicit retry resolves them.
No business endpoint, persistence schema or production-gate change is introduced.
See [CUSTOMER_CHECKOUT.md](development/CUSTOMER_CHECKOUT.md).

**Private booking access (#33):** Express reservations now owns paired lookup,
booking-scoped authentication, status refresh and logout. Shared checkout phone
normalization compares immutable booking-time contact, not mutable profiles.
PostgreSQL enforces independent 15-minute sessions, atomic distributed quotas,
immutable scope and one-way revocation. Reads revalidate after session locks;
future mutations must call the repository authorizer in their own ordered
transaction after domain locks. Safe projections expose original agreement
amounts and explicitly unavailable financial balances, without PII/internal
events. No inventory/payment mutation or Next business endpoint is added.
See [BOOKING_ACCESS.md](development/BOOKING_ACCESS.md); customer UI and payment commands
remain #36/#42, and deployment proxy/retention decisions remain open.

[PRD](PRD.md) · [Design](DESIGN.md) · [Database](DATABASE.md) · [API](API.md) · [Agent rules](../AGENTS.md)

### Package and website media (#168)

Package imagery and website hero/gallery have separate placement state. Both
reference the same validated media objects. The Owner save replaces only the
selected placement scope within the Product-first transaction and logs the
change. Public images are served only from currently public placements or the
legacy published gallery during transition.
