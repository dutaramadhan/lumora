# Lumora

**Lumora** is an Indonesian web platform for renting standing rotary displays used for _lamaran_, _seserahan_, weddings and family events. Its MVP supports guest booking, date-based availability, Midtrans rental payments, and Admin/Owner operations from handoff through inspected return and deposit settlement.

> **Repository:** https://github.com/dutaramadhan/lumora  
> **Documentation status:** Design and technical planning are specified, but this document does **not** claim that the Next.js/Express.js applications have already been initialized or that any setup command has been verified against the current GitHub repository. Follow the implementation GitHub Issues to create and validate the actual code and scripts.

## MVP at a glance

- One catalog product, initially **two physical units**: `ROTARY-001` and `ROTARY-002`.
- Public website, product page, date-based availability and **guest checkout** for any quantity within eligible stock (no customer account).
- Atomic **30-minute holds**, verified Midtrans Snap payment for DP or full payment, and booking status by **code + WhatsApp**.
- Admin/Owner dashboard for bookings, calendar, manual transactions, maintenance, delivery/pickup, returns, inspection, damage, manual deposit, expenses and operational cash reporting.
- No double allocation for overlapping unit/date ranges, including concurrent requests and manual Admin bookings.

## Technology and repository layout

| Layer           | Technology                               | Folder                        | Responsibility                                                                |
| --------------- | ---------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------- |
| Frontend        | Next.js App Router, TypeScript           | `fe/`                         | Customer site, checkout, Admin UI                                             |
| Backend         | Express.js, TypeScript, modular monolith | `be/`                         | REST API, auth, availability, allocation, booking, payment and business rules |
| Database        | PostgreSQL                               | Backend-managed migrations    | Transactional persistence and integrity                                       |
| Rental payments | Midtrans Snap                            | Backend-integrated            | Verified server-side payment processing                                       |
| Deposit         | Manual                                   | Backend-managed audit records | Held/refunded/used money separate from revenue                                |

Target layout:

```text
lumora/
├── fe/                       # Next.js application (created in implementation phase)
├── be/                       # Express.js application (created in implementation phase)
├── docs/
│   ├── PRD.md                # MVP product requirements and acceptance tests
│   ├── DESIGN.md             # UI/UX direction and proposed design tokens
│   ├── ARCHITECTURE.md       # Domain boundaries, availability/payment workflows
│   ├── DATABASE.md           # Proposed schema, constraints, migrations
│   └── API.md                # API minimum and proposed contract details
├── AGENTS.md                 # Rules for coding agents and GitHub workflow
├── README.md
├── .gitignore                # Local secrets, dependencies and generated output
└── .env.example              # Secret-free configuration template
```

This is a **target**, not proof all paths are present in the remote repository.

## Documentation guide

Original product/system references remain directly under `docs/`. Guides, decision
records and UI proposal artifacts created during development are grouped under
[`docs/development/`](docs/development/README.md); use its index for navigation.
This folder separation does not change any document's approval status.

Read in this order:

1. [`docs/PRD.md`](docs/PRD.md) — **business source of truth**; feature scope, BR/FR/PAY/DEP and AC-01–10.
2. [`docs/DESIGN.md`](docs/DESIGN.md) — visual direction (Indonesian, ivory/cream/gold, mobile-first) and interaction expectations. Detailed token values are **proposals**.
3. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system design, same-origin API, transaction/hold and provider workflow.
4. [`docs/DATABASE.md`](docs/DATABASE.md) — proposed PostgreSQL entities, indexes, status/monetary rules.
5. [`docs/API.md`](docs/API.md) — PRD-mandated routes and proposed JSON contracts.
6. [`AGENTS.md`](AGENTS.md) — permanent instructions for implementation agents, issue conventions and test obligations.

If documents disagree, the PRD controls business requirements; record a conflict rather than changing business policy by assumption.

[MVP contract decisions (#18)](docs/development/decisions/0018-mvp-contracts.md) select common API envelopes, precision-safe scalar encoding, sessions/CSRF, pagination, command routes, snapshots/refunds and lock/reconciliation ordering. This is a technical implementation baseline, not a claim of business API implementation or owner policy approval. Event notes are optional per the owner's clarification; other owner decisions remain in #12.

## Local development tooling

The npm workspace, Express TypeScript backend, Next.js App Router frontend and PostgreSQL migration harness are initialized. Backend Admin/Owner authentication and Owner user-management APIs are implemented, with a focused `/admin/settings/users` screen. The admin shell/sign-in are implemented; operational pages still show unavailable states until their owning issues implement them. Catalog/physical-unit seeds and Owner-approved descriptive content APIs are now implemented; protected binary media upload/access is implemented in Express with PostgreSQL storage (see [MEDIA.md](docs/development/MEDIA.md)); versioned business configuration and server quote are implemented (see [BUSINESS_CONFIG.md](docs/development/BUSINESS_CONFIG.md)); Owner product/photo and business configuration editors are implemented at `/admin/products` and `/admin/settings` (see [OWNER_EDITOR.md](docs/development/OWNER_EDITOR.md)); customer landing/product/legal pages are implemented in #27 (see [PUBLIC_CATALOG.md](docs/development/PUBLIC_CATALOG.md)); checkout, approved contact and final launch gates remain separate work.

The shared inventory allocator (#29) and provisional `GET /api/availability`
(#30) are implemented; [AVAILABILITY.md](docs/development/AVAILABILITY.md) records strict query
validation, no-hold semantics and the unresolved #12 production scheduling gate.
The current production wiring fails closed without approved scheduling. Customer
availability UI is implemented in #34 (see [CUSTOMER_AVAILABILITY.md](docs/development/CUSTOMER_AVAILABILITY.md)); checkout and launch gates remain separate.

Private inventory/history and reasoned, versioned condition/maintenance APIs are
implemented in #31 (see [INVENTORY.md](docs/development/INVENTORY.md)). Commands share booking
serialization and audited idempotency. The [inventory workspace](docs/development/INVENTORY_UI.md) now consumes these commands, with cross-month current/next booking reads and private per-unit photos. Apply the additive photo migration before backend rollout.
Maintenance creation still requires approved #12 scheduling; repair closure is #54.

The guest checkout hold engine (#32) is implemented in Express with canonical
validation, immutable quotes and exact 30-minute atomic holds; see
[CHECKOUT.md](docs/development/CHECKOUT.md). Public bootstrap intentionally returns
`CHECKOUT_NOT_READY` until approved scheduling and the real payment adapter (#39)
are integrated. Receipt replay is not current booking/payment status or a renewed
hold. No Snap token or production hold is fabricated.

Private booking lookup/status/logout (#33) is implemented in Express. Code plus
booking-time WhatsApp creates a 15-minute booking-scoped HttpOnly session;
throttling, CSRF and private no-store responses protect follow-up reads. See
[BOOKING_ACCESS.md](docs/development/BOOKING_ACCESS.md) for routes and migration details.
The customer status screen is documented below in #36; live financial balances and payment
commands remain dependent work, represented as unavailable rather than zero.

The guest checkout UI (#35) at `/checkout` now collects guest/event/fulfillment
details and consent, displays authoritative server quotes, and preserves the same
payload/idempotency key on uncertain retries. Public checkout remains gated until
payment/scheduling integration is ready; no payment success is simulated. See
[CUSTOMER_CHECKOUT.md](docs/development/CUSTOMER_CHECKOUT.md) for behavior and verification.

The protected booking screen (#36) at `/booking` or `/booking/[code]` now verifies
code plus booking-time WhatsApp, displays scoped reservation status/usage and
historical agreement amounts, and clears private data before session refresh or
logout. Financial balances and activity history are explicitly unavailable until
their backend integrations. See [CUSTOMER_BOOKING.md](docs/development/CUSTOMER_BOOKING.md).

Payment persistence (#38) now includes durable attempts, append-only normalized
events, verified refund records and exact internal net/outstanding/review-funds
views. No provider integration, public balance or payment command is enabled.
See [PAYMENT_PERSISTENCE.md](docs/development/PAYMENT_PERSISTENCE.md) for migration, lock order,
aggregate semantics, production boundaries and PostgreSQL tests.

Sandbox Snap initiation (#39) now has a durable once-only provider flow and an
explicit `npm run test:sandbox --workspace be` probe using private local credentials
and a disposable test database. Token creation/replay was verified against the
real sandbox; that initiation-only probe does not establish settlement. Public checkout remains
gated. See [MIDTRANS_SNAP.md](docs/development/MIDTRANS_SNAP.md) for setup and recovery limits.

Verified sandbox notifications (#40) now authenticate signatures and fetch current
provider status before atomic receipt/hold confirmation or review. See
[MIDTRANS_NOTIFICATIONS.md](docs/development/MIDTRANS_NOTIFICATIONS.md) for endpoint setup,
retry behavior, test evidence and remaining reconciliation/delivery boundaries.

Pending-payment reconciliation (#41) now runs a lease-coordinated backend worker
with bounded retry/review and atomic verified hold release. See
[PAYMENT_RECONCILIATION.md](docs/development/PAYMENT_RECONCILIATION.md), including
the `payments:reconcile` operator command and sandbox cancellation access limits.

Scoped final-balance payments (#42) now reuse current verified ledger amounts and
the once-only Snap flow, with booking/Admin authorization and CSRF. Normal runtime
remains gated until approved final scheduling is integrated. See
[FINAL_PAYMENTS.md](docs/development/FINAL_PAYMENTS.md) for contracts and recovery limits.

Manual finance (#43) now provides audited Admin/Owner receipt recording and
Owner-authorized refund request/verification with exact budgets and immutable
proof. See [MANUAL_FINANCE.md](docs/development/MANUAL_FINANCE.md); no automatic
provider disbursement or booking-cancellation refund is enabled.

Payment review (#44) adds Owner-only case APIs and explicit refund/rebooking
outcomes. See [payment review](docs/development/PAYMENT_REVIEW.md). The Admin
workspace remains separate; rebooking retains production scheduling gates.

Customer payment UI (#45) now supports validated sandbox Snap Redirect, protected
current rental balances and explicit same-key final-payment recovery. See
[customer payments](docs/development/CUSTOMER_PAYMENTS.md); approved scheduling
and real-provider launch acceptance remain gated. No browser SDK/client key is
required for Redirect mode.

The authenticated [Admin payment workspace](docs/development/ADMIN_PAYMENTS.md)
at `/admin/payments` provides ledger/balance reads, actual manual receipts,
Owner refund/case-review commands, explicit retry and private evidence. The local
customer sandbox still has no active Admin fixture account by default.

For a runnable isolated UI trial, see [local Midtrans sandbox](docs/development/LOCAL_SANDBOX.md):
`npm run sandbox:setup`, then `npm run sandbox`; after the bank simulator, use
`npm run sandbox:sync -- KODE_BOOKING`. It uses a separate marked database and
clearly synthetic rates/scheduling, preserving ordinary local data and production gates.

Payment acceptance (#47) adds `npm run test:sandbox:payment --workspace be`:
real BCA sandbox simulation for DP, final and full payment with backend-verified
confirmation, exact balances and duplicate observations in disposable test DBs.
See [acceptance evidence and remaining provider limits](docs/development/PAYMENT_ACCEPTANCE.md).

Admin reservation commands (#48) support manual holds, safe date edits,
cancellation and Owner-only unpaid approval. See
[contracts and policy gates](docs/development/ADMIN_RESERVATIONS.md); original
prices and actual payment/refund records remain separate from operational status.
Apply the reviewed backend migration before restart. Reservation screens are implemented in #50.

Operational reads (#49) now provide protected reservation list/detail, unit month
calendar and dashboard facts with exact balances, an expected-only deposit
projection and provisional policy-gated stock. See
[query contracts and KPI sources](docs/development/OPERATIONAL_QUERIES.md).
The reservation/calendar UI is implemented in #50; dashboard UI remains #57.

Admin reservation screens (#50) now include filters/detail, manual entry, safe
command confirmation/retry and a unit month calendar with a list alternative.
See [UI behavior and verification](docs/development/ADMIN_RESERVATION_UI.md).
`npm run test:contracts --workspace fe` validates the client against real Express
and disposable PostgreSQL, using TEST_DATABASE_ADMIN_URL; no provider key is needed.

Manual deposit finance (#55) now has a dedicated protected ledger, pre-handoff
receipt, post-inspection use/refund and separate damage-receipt API. Apply the
additive deposit migration before backend restart. Expected deposit is not cash;
all-unit inspection remains fail-closed until #54's physical writer is available.
See [deposit contracts, accounting and rollout](docs/development/DEPOSITS.md).
Settlement UI and whole-lifecycle acceptance remain #56/#58.

Fulfillment backend (#52) now supplies protected delivery/pickup reads and explicit
prepare/ready/handover commands with atomic per-unit recipient/time/evidence logs.
Owner approved pickup shortcuts and verified snapshot DP as the handover minimum;
actual deposit and shared physical-clearance gates remain mandatory. Apply the
additive fulfillment migration before backend restart. Production operating-window
approval remains #12; local sandbox uses a clearly synthetic same-start-day window.
See [fulfillment contracts and rollout](docs/development/FULFILLMENT.md).
Admin and Owner can review schedules and record preparation, deposit receipt,
and per-unit handover in [Pengiriman & pickup](docs/development/FULFILLMENT_UI.md)
at `/admin/deliveries` (#53). Return and inspection operations are tracked in #54.

### Prerequisites

- **Node.js 22.23.1** (pinned in `.nvmrc`, `.node-version` and `package.json`).
- **npm 10.9.8** (pinned in `packageManager` and `engines`). Use the npm version bundled with the pinned Node distribution, or install that exact npm version.
- `.npmrc` enforces engine versions and exact dependency saves. Change runtime pins together in a reviewed upgrade; [Node 22 reaches end of support on 30 April 2027](https://github.com/nodejs/Release#release-schedule), so upgrade before then.
- PostgreSQL 17 is the verified database baseline. Backend startup/migrations require a dedicated database and `DATABASE_URL`; real DB tests and backend smoke require a separate test admin connection. Routine `npm run check` does not require PostgreSQL. Midtrans sandbox is used only by the explicit probe described above.

### Install and run quality checks

```bash
# Run from the repository root, including on Windows PowerShell.
npm ci
npm run check
```

One root `package-lock.json` covers both workspaces. Use `npm ci` for clean installs and `npm install` from the root when intentionally updating dependencies; do not create workspace lockfiles or use a second package manager.

| Command                | Current behavior                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `npm run lint`         | ESLint flat config checks JavaScript and TypeScript, with separate browser/backend globals |
| `npm run format:check` | Prettier checks tooling/configuration and README formatting                                |
| `npm run format`       | Formats the same files in place                                                            |
| `npm run typecheck`    | Strictly checks root tooling, then runs each workspace's typecheck script when present     |
| `npm test`             | Runs Node's built-in tooling tests, then workspace test scripts when present               |
| `npm run check`        | Runs lint, format check, typecheck and tests in sequence; stops on failure                 |

Root tests prove the linter, strict compiler and formatter reject invalid fixtures and accept valid ones. Both workspaces run real strict typechecks and tests: backend configuration/HTTP/lifecycle tests and frontend API transport/decoder tests. Frontend typecheck first generates Next route types, including on a clean checkout. Node's built-in test runner covers unit/integration tests; Playwright interaction checks run as a frontend smoke subtest in CI. Real PostgreSQL tests run separately and are included in CI (see below).

`tsconfig.base.json` enables strict types, unchecked-index protection and exact optional properties. Application configs must extend it, choosing framework-appropriate module/JSX settings. Root `tsconfig.json` checks the JavaScript tooling with `checkJs`. ESLint provides the recommended TypeScript rules; framework-specific rules are added with the relevant application. Supplied source docs are excluded from bulk formatting to preserve their original layout; planning output and generated files are also ignored.

### Environment configuration

Copy `.env.example` to a gitignored root `.env` for the backend. Backend dev/start load it using Node's native env-file support without overriding exported process variables. The template contains empty secrets and sandbox-only integration defaults; credentials must remain backend-only. Next loads only its own standard `fe/.env*` files and process environment; never copy the backend `.env` there. The frontend shell needs no environment values. Current template names:

| Scope    | Suggested variable                | Purpose                                                                    |
| -------- | --------------------------------- | -------------------------------------------------------------------------- |
| Backend  | `DATABASE_URL`                    | PostgreSQL connection URI                                                  |
| Backend  | `PORT`                            | Internal Express port                                                      |
| Backend  | `HOST`                            | Bind host, defaults to `127.0.0.1`; use `0.0.0.0` explicitly in containers |
| Backend  | `NODE_ENV`                        | `development` (default), `test` or `production`                            |
| Backend  | `SHUTDOWN_TIMEOUT_MS`             | Graceful shutdown deadline, defaults to `10000`; range 1–60000             |
| Backend  | `SESSION_SECRET`                  | Backend HMAC secret for privacy-safe database login-throttle keys          |
| Backend  | `PUBLIC_ORIGIN`                   | Exact external browser origin for login/CSRF checks; HTTPS in production   |
| Backend  | `MIDTRANS_SERVER_KEY`             | Sandbox or production server secret (backend only)                         |
| Backend  | `MIDTRANS_ENVIRONMENT`            | Sandbox vs production                                                      |
| Backend  | `BUSINESS_TIMEZONE`               | Defaults to `Asia/Jakarta`                                                 |
| Frontend | `NEXT_PUBLIC_API_BASE_PATH`       | Usually `/api` behind same-origin reverse proxy                            |
| Frontend | `NEXT_PUBLIC_MIDTRANS_CLIENT_KEY` | Only if required for the selected Snap integration style                   |

Do not expose server keys, database credentials or session secrets via `NEXT_PUBLIC_*`. Configure CSRF, session cookie policy, upload storage, origin/HTTPS and allowed webhook callback URL according to the implementation architecture.

### Backend commands

```powershell
# From the repository root (PowerShell); copy once and keep credentials private.
Copy-Item .env.example .env
npm run dev --workspace be
```

On other shells, use the equivalent file-copy command. Provision the application database and configure `DATABASE_URL`, `PUBLIC_ORIGIN` and `SESSION_SECRET` first. `npm run dev --workspace be` validates configuration and applies pending migrations through `predev` before starting watch mode; it requires `NODE_ENV=development` (also the default when unset). `PORT` is required (integer 1–65535); the template supplies `3001`. Invalid config or migration failure exits nonzero before any listener starts, with safe status/guidance rather than configuration values. `BUSINESS_TIMEZONE` must be `Asia/Jakarta`. Unused Midtrans credentials are not required yet.

| Command                                     | Behavior                                                                               |
| ------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npm run dev --workspace be`                | Apply migrations once in development, then watch TypeScript source; load root `.env`   |
| `npm run build --workspace be`              | Compile `be/dist/` plus standalone migration JS/SQL in `be/dist-migrations/`           |
| `npm run start --workspace be`              | Run the compiled server; build first; load root `.env` if present                      |
| `npm run db:migrate --workspace be`         | Apply reviewed source migrations explicitly (requires dev tooling)                     |
| `npm run db:migrate:release --workspace be` | Run compiled migration artifact in a separate release job (no tsx/TypeScript required) |
| `npm run typecheck --workspace be`          | Strictly check backend source and TypeScript tests                                     |
| `npm test --workspace be`                   | Run config, HTTP readiness and shutdown tests                                          |
| `npm run smoke --workspace be`              | Build and exercise the compiled entrypoint, including invalid-config startup           |

With the template port, `GET http://127.0.0.1:3001/api/health` returns `200 {"status":"ready"}` only while the listener and a live PostgreSQL query are ready. It reports `503 {"status":"not_ready"}` on DB failure or while stopping. This checks database connectivity, not schema completion, providers or bookability. All unimplemented routes return JSON 404. SIGINT/SIGTERM stop readiness, close the listener, drain requests and close the connection pool; a deadline bounds stuck connections/cleanup. Native signal delivery differs on Windows; lifecycle cleanup is exercised directly in portable tests. Backend smoke now requires the isolated test admin URL described below.

### Backend Admin/Owner authentication

Ensure migrations are applied before starting the updated backend: the development npm command does this automatically, while production uses the separate release step below. Startup also requires `PUBLIC_ORIGIN` and a random backend-only `SESSION_SECRET` of at least 32 bytes. The template's origin is only the local frontend origin; set the approved external HTTPS origin for production (`NODE_ENV=production`). Do not use an arbitrary forwarded Host header as the origin. Configure a locally generated random secret in `.env` or your secret manager; never use the test fixtures as credentials.

The initial Owner is created explicitly, never seeded with a default password:

1. Migrate a dedicated application database.
2. Set `BOOTSTRAP_OWNER_EMAIL` for this invocation only.
3. Pipe a password from a secure prompt/secret manager to `npm run auth:bootstrap-owner --workspace be` through stdin. Do not supply passwords in argv, environment variables or checked-in files. Direct TTY input is refused rather than echoed. Passwords must be 8–128 characters and contain no newline; no trimming/truncation is applied except one final stdin line ending.

PowerShell example (the secret value is never part of command history):

```powershell
$env:BOOTSTRAP_OWNER_EMAIL = Read-Host 'Owner email'
$ownerPassword = Read-Host 'Owner password' -AsSecureString
$ownerPasswordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ownerPassword)
try {
  [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ownerPasswordPointer) | npm run auth:bootstrap-owner --workspace be
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ownerPasswordPointer)
  $ownerPassword.Dispose()
  Remove-Item Env:\BOOTSTRAP_OWNER_EMAIL
}
```

The CLI succeeds only on an empty user store and records `OWNER_BOOTSTRAPPED` atomically. Concurrent/repeated bootstrap cannot create a second initial Owner or reset credentials; this CLI has no force/overwrite mode. Argon2id stores a salted password hash (19 MiB, two iterations, one lane); password values are not persisted or logged.

Implemented endpoints: `POST /api/admin/auth/login`, `GET /api/admin/me`, and `POST /api/admin/auth/logout`. Login accepts only JSON `{email,password}`, checks exact Origin (Referer-origin fallback), normalizes email, returns a generic failure for unknown/inactive/wrong-password users, and rotates an existing browser session on success. Database-backed quotas count valid login attempts (success and failure): 20 per socket-source IP and 5 per normalized account per 15-minute fixed window. Quota keys are HMAC digests, not raw email/IP; quotas work across instances. Forwarded IP headers are intentionally not trusted. A deployment proxy aggregates source-IP quota until an explicitly trusted-proxy design is configured in #67; never enable blanket proxy trust to bypass this protection.

The `lumora_admin` cookie is host-only, Path=/, HttpOnly, SameSite=Lax, Secure in production and limited to eight hours. Only its SHA-256 digest is stored in PostgreSQL. `/me` returns minimal identity/role and `csrf_token` under the selected business envelope with private no-store caching. Unsafe authenticated requests require `X-CSRF-Token` plus the exact configured Origin/Referer. Logout revokes the stored session and clears the cookie. Each request reloads active user/role and DB expiry, so deactivation/role changes apply without trusting stale client claims. `SESSION_SECRET` protects throttle keys; rotating it does not itself revoke opaque session rows.

`authenticateAdmin`, `protectAdminMutation` and `requireRoles` are reusable backend guards. The admin router runs authentication/CSRF before passing to future Admin modules; owner-only handlers explicitly require OWNER. Auth bootstrap/login/logout changes have actor/time/target audit records; failed logins have a generic actor-free event. Passwords, raw session IDs, CSRF tokens, email and IP are absent from these audits. Retention/cleanup operations remain an explicit production-readiness decision, not an assumed deletion policy. Auth/user-access migrations refuse rollback when auth or later-domain data exists; use forward repairs.

### Owner-managed access and recovery (#20)

After migrating, an authenticated Owner can open `/admin/settings/users` to list, create, edit, deactivate/reactivate and reset passwords for Admin/Owner accounts. The focused page uses native accessible controls, Indonesian loading/error/permission states and paginated cards. Its shared admin session provider verifies `/api/admin/me` first, keeps CSRF only in memory, and never puts user data or credentials in static HTML, local storage or URLs. Anonymous/Admin visitors see no management controls; Express independently denies their requests. Sign in at `/admin/login` or directly open the protected page. Local development can enable the loopback API rewrite below; production requires the same-origin TLS proxy (#67).

Only ADMIN and OWNER are permitted; no permission-grant system or customer accounts are introduced. All successful edits revoke that user's sessions, even for an email/password edit or reactivation; editing yourself therefore requires signing in again. The server serializes access changes, rechecks the acting Owner's live session, and refuses removal/demotion of the last active Owner. Each edit requires the displayed `version`; a stale editor gets `409 USER_VERSION_CONFLICT` and must reload. Database unique email conflicts are `409 EMAIL_ALREADY_EXISTS`. Audits contain actor/target plus redacted role/active changes and email/password-change flags, never their secret/PII values. Password resets require private out-of-band delivery; there is no email/reset-link service.

Prefer recovery by another active Owner through this screen. If every Owner is locked out, an authorized database operator can recover **one existing OWNER UUID** using `npm run auth:recover-owner --workspace be`. Identify and verify that account through trusted records/DB access; take a backup and record the operator identity and incident reference in the restricted operations log. Set `RECOVER_OWNER_ID` to that UUID and `CONFIRM_OWNER_RECOVERY=recover-existing-owner` only for this run. Pipe the new password using the same secure prompt/BSTR cleanup above, replacing the bootstrap npm command with `auth:recover-owner`. Never pass the password via command arguments/environment or shell history. Clear the two recovery variables afterward.

Recovery refuses missing confirmation, invalid/nonexistent IDs, Admin targets and weak passwords. It never creates/promotes accounts or changes email, but atomically sets the existing Owner active, replaces its password, increments its version, revokes all sessions and records `OWNER_RECOVERED_BY_OPERATOR` with a null application actor (the operator is identified in the restricted operations log). Run only from the trusted backend/operator environment with the intended `DATABASE_URL`; this command is not exposed over HTTP. Sign in with the recovered credentials, verify access/audit, and revoke temporary operator access. Actual backup/restore verification remains #67.

Local backend startup without auth migrations/config fails safely. The admin shell now verifies the backend session before private screens mount. Dashboard metrics and other operational sections remain unavailable until their owning issues implement them; the navigation shell does not claim those workflows are done.

### Frontend commands

Shared accessible controls/dialogs/status presentation are documented in [UI_PRIMITIVES.md](docs/development/UI_PRIMITIVES.md), including proposed tokens, contrast and system-font hosting/rights. The user-access and sign-in screens consume them.

Frontend smoke now includes real browser interaction checks. After `npm ci`, install the matching test browser once:

```powershell
npm exec --workspace fe -- playwright install chromium
npm run smoke --workspace fe
```

Linux CI uses `playwright install --with-deps chromium`. Alternatively, Windows with installed Edge may set `$env:PLAYWRIGHT_CHANNEL='msedge'` for the smoke command; Chrome uses `chrome`. Missing browsers fail explicitly. Tests use controlled API responses for UI states; Express/PostgreSQL tests remain the authority for persistence/security. No third-party font assets or external font requests are introduced. Full screen-reader/device/real-content QA remains #66.

| Command                            | Behavior                                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------------------------- |
| `npm run dev --workspace fe`       | Start Next development at `http://127.0.0.1:3000`                                             |
| `npm run build --workspace fe`     | Compile and prerender the customer/admin shells into gitignored `fe/.next/`                   |
| `npm run start --workspace fe`     | Serve the production build at `http://127.0.0.1:3000`; build first                            |
| `npm run typecheck --workspace fe` | Generate Next route types and run strict TypeScript checks                                    |
| `npm test --workspace fe`          | Verify the API transport's decoding, failure and namespace boundaries                         |
| `npm run smoke --workspace fe`     | Build, verify production/development HTTP pages, and test accessible user-access interactions |

Pass `-- --port 3002` to frontend dev/start to change the port. Both bind to loopback by default; a deployment may explicitly override `--hostname`. Next 16 does not run ESLint as part of `next build`, so run `npm run check` separately. Next/React and matching ESLint/types are pinned; no remote fonts or product images are required for the foundation build.

Public `/` is still a non-indexed content placeholder. `/admin` now supplies an authenticated presentation shell with responsive navigation and sign-in; business sections remain explicit unavailable states. Session behavior, privacy boundaries and local setup are recorded in [ADMIN_SESSION.md](docs/development/ADMIN_SESSION.md).

`fe/src/lib/api/client.ts` remains the public same-origin GET boundary. Admin workflows share `lib/api/admin.ts` for typed login/logout/me, bounded no-store requests, safe errors, CSRF and session invalidation; private values stay in memory. No Next business handlers/Server Actions are added. Enable the optional development proxy by placing `LUMORA_DEV_API_ORIGIN=http://127.0.0.1:3001` in `fe/.env.development.local`, with backend `PUBLIC_ORIGIN=http://127.0.0.1:3000`, then start both apps and open `http://127.0.0.1:3000/admin/login`. Only explicit HTTP loopback origins are accepted for development. Production ignores that setting. Use the same-origin reverse proxy from #67 or the `LUMORA_API_ORIGIN` HTTPS upstream documented in the [hosted preview guide](docs/development/HOSTED_DEPLOYMENT.md).

Next generates `fe/next-env.d.ts` and route types; these are ignored and regenerated by typecheck/dev/build. Detailed responsive/accessibility browser QA remains in #66; current smoke tests verify real HTTP rendering, not visual pixel accuracy. To disable Next's optional anonymous telemetry during local commands, set `NEXT_TELEMETRY_DISABLED=1` in your shell.

### Database and seeds

- Driver: pinned `pg`; migration framework: pinned `node-pg-migrate` with reviewed SQL files in `be/migrations/`. No ORM is introduced.
- Provision an empty, dedicated PostgreSQL database and a role permitted to apply migrations there; set its backend-only URI in `DATABASE_URL`. Use TLS according to your database deployment; never disable certificate verification to solve connection errors. Neither command creates the database. Only the explicit npm development workflow automatically migrates before watch starts; the server entrypoint and production startup never run DDL.
- Run `npm run db:migrate --workspace be` from the root after setting `.env`. It creates the `lumora` schema and `public.schema_migrations` history. Auth/catalog/media/business-configuration tables and safe unpublished/inactive identity seeds are present; later migrations must qualify application table names with `lumora`.
- Migration execution uses a transaction and the framework's advisory lock/order checks. Re-running applied migrations is a no-op. Never modify applied migrations; add a forward repair. A failed transaction leaves unapplied SQL/history changes rolled back, so correct an **unapplied** migration and retry. Tests prove failure recovery and empty-schema down/up replay. Foundation down refuses to drop a nonempty schema (no CASCADE); no destructive down command is exposed for normal operation. Production backup/restore and disaster recovery remain in #67.
- Pool connections set UTC and ISO date style. Scalar DATE/BIGINT/TIMESTAMPTZ results remain strings, preserving local date, whole-rupiah integer and full microseconds. Use parameterized SQL and BigInt for exact internal arithmetic, then explicit validated DTO conversion; never pass these values through Number/Date casually. Public money/timestamp DTO encoding remains a contract decision in #18.

### Automatic development migrations and production release (#78)

`npm run dev --workspace be` runs `predev` exactly once per invocation, validates the backend/auth config, applies reviewed SQL, then starts Node watch. Source reloads restart only the server; they do not repeat `predev`. After adding a migration or changing environment configuration, stop and rerun the npm development command. The watched child loads the optional root `.env` itself (exported variables still win), avoiding Node 22's Linux watcher error for a missing optional env file. Directly launching `src/server.ts`, using `npm start`, importing a module, running unit tests, or calling health/request handlers never applies migrations. Do not bypass npm lifecycle scripts with `--ignore-scripts` when relying on the development hook. The dev hook refuses non-development environments before changing the DB.

Build release artifacts in a build environment with dev dependencies:

```powershell
npm ci
npm run build --workspace be
```

Ship root `package.json`, `package-lock.json`, `.npmrc`, `fe/package.json` (workspace manifest only), `be/package.json`, `be/dist/` and **all of `be/dist-migrations/`** with the same directory structure. The latter contains compiled CLI/runner/config JavaScript and the reviewed SQL copied by the build, independently of source files. Never build or copy SQL from a different revision than the app. A failed build must not be deployed. Missing/empty SQL artifacts make migration fail rather than report a false success.

Install production dependencies on the target or in the deployment image:

```powershell
npm ci --omit=dev --workspace be --include-workspace-root=false
```

In a **separate release job**, supply the backend-only migration-role URI as `DATABASE_URL` through the secret manager/environment, then run:

```powershell
npm run db:migrate:release --workspace be
```

Only roll out/start backend instances if that command exits zero. Supply each runtime instance its own runtime-role `DATABASE_URL`, `NODE_ENV=production`, approved HTTPS `PUBLIC_ORIGIN`, random `SESSION_SECRET` and other backend config, then run `npm run start --workspace be`. The migration command needs only its DB connection, not the HTTP/auth secrets. It loads root `.env` if present without overriding exported variables; avoid carrying migration credentials in the runtime `.env`. Never place credentials in argv, logs, frontend env or checked-in artifacts. This provides commands/runbook; actual deployment integration, TLS and restore verification remain #67.

Provision a dedicated migration role with ownership/DDL rights on its application schema and migration history; the ordinary runtime role should have only schema USAGE and required SELECT/INSERT/UPDATE/DELETE (and sequence usage where needed), not schema/table ownership or CREATE/ALTER/DROP. After schema changes, the migrator must grant required runtime access; configure default privileges for future objects. The runtime does not need access to `public.schema_migrations`. Roles/database/TLS must be provisioned separately; this issue never creates credentials or grants privileges automatically.

The existing advisory lock is explicitly **fail-fast**: a competing runner exits nonzero immediately; connection establishment is bounded to 2 seconds, SQL statements to 30 seconds and client queries to 35 seconds. These are per-operation bounds, not a whole-release deadline; the deployment job must also have an overall deadline. Pending migrations run in one transaction. A migration/data lock failure stops startup/release; identify the failing reviewed migration/competing job in a trusted operator environment, fix an unapplied migration or add a forward repair, and retry. Do not disable locks, reset data, replay applied files or automatically run down. Release the migration connection before serving traffic. Keep migrations compatible with both old and new app instances during rollout (expand first, contract in a later release after old instances stop); rolling back code does not automatically roll back schema.

`node-pg-migrate` remains pinned at 9.0.0 but is now a production dependency so the compiled release command works with `--omit=dev`. The HTTP server does not import the migrator. Audit currently reports three moderate entries in the migrator/glob/minimatch chain that were previously dev-only; migration file paths/SQL come exclusively from trusted reviewed artifacts. No forced major override/downgrade is applied as part of this workflow change; dependency remediation still needs a compatible reviewed update.

Real PostgreSQL integration tests require `TEST_DATABASE_ADMIN_URL`, a separate test-only admin URI with CREATEDB/own-database drop permission. The harness generates a unique `lumora_test_<uuid>` database for each test and drops only that database; it never migrates or drops the admin URI's database or `DATABASE_URL`. Use a dedicated local/CI instance, never a production target. The setting can live in root `.env` or exported process environment; `.env.example` intentionally leaves it empty.

```bash
npm run test:db --workspace be
npm run test:contention --workspace be
npm run smoke --workspace be
```

Missing test admin configuration fails explicitly, without silently skipping. Tests use independent PostgreSQL connections and cover migration idempotency/replay, atomic failure recovery, precision round trips, transaction rollback, real DB outage/readiness and pool cleanup. Development tests launch the actual npm/watch workflow in isolated source copies, including config/SQL/DB/lock failure and restart behavior. Backend smoke builds and tests a separately copied release artifact, performs an offline production-only install from npm's cache (populated by the initial `npm ci`), proves tsx/TypeScript are absent, and tests release migration plus production startup with read-only connections. Both commands run in the CI database job. Issue #37 adds six independent-process checkout/Admin races with observed PostgreSQL lock waits; the focused `test:contention` command runs those cases alone. The full eligibility/rollback and synthetic-policy evidence is mapped in [INVENTORY_CONTENTION.md](docs/development/INVENTORY_CONTENTION.md).

- #23 seeds **one unpublished product** and **two inactive, unassessed units** (`ROTARY-001`, `ROTARY-002`). Owner content APIs use immutable revisions/explicit approval; public GET returns 404 until published and always remains unbookable until the owning pricing/booking integrations. Activation/condition commands remain #31; Owner editing is implemented in #26; customer landing/product/legal UI is implemented in #27; availability/booking remain dependent issues. #25 adds Owner-approved versioned commercial configuration and exact server quotes; no prices are seeded and checkout stays disabled pending booking/payment/operational gates. See [BUSINESS_CONFIG.md](docs/development/BUSINESS_CONFIG.md). #24 adds private image evidence and separately Owner-approved catalog previews; see [MEDIA.md](docs/development/MEDIA.md) for binary upload/access, 5 MiB limits, retained originals, approval/soft archive and deployment requirements. See API §4 and DATABASE §9.
- Do **not** treat PRD example prices (`Rp850.000`, `Rp200.000` deposit, etc.) as approved commercial values.
- Do **not** publish fabricated physical dimensions/photos or accept live payments before business values/policies are approved.

## Continuous integration and review

`.github/workflows/ci.yml` runs on every pull request, push to `main`, and manual dispatch. Three independent Ubuntu jobs each install the pinned Node/npm toolchain and run a clean `npm ci` against the root lockfile:

| Check                                      | Commands and coverage                                                                                                                                                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Quality checks`                           | `npm run check`: ESLint (including Next rules), Prettier, strict root/FE/BE typechecks, tooling tests and both workspace unit/HTTP suites                                                                                             |
| `Frontend build and smoke`                 | `npm run smoke --workspace fe`: production Next build, dev/production HTTP smoke, and Chromium accessibility interactions                                                                                                             |
| `PostgreSQL integration and backend smoke` | `npm run test:db --workspace be`, `npm run test:contracts --workspace fe`, then `npm run smoke --workspace be`: isolated real DB migration/recovery/precision/readiness tests, backend production build and compiled-entrypoint smoke |

The database job provisions disposable PostgreSQL 17.9, waits for its health check and supplies a test-only admin URI. Its passwordless trust authentication is restricted to the ephemeral runner's loopback service port; this is not a deployment/production configuration. The harness creates/drops uniquely named test databases and the runner removes the service at job completion. No real DATABASE_URL, Midtrans key, session secret or repository credential is needed by tests. Never add production secrets to PR workflows or enable shell tracing/environment dumps; existing config/CLI tests assert sensitive values are not logged.

Actions are pinned to verified commit SHAs. The token has only `contents: read`, checkout does not persist credentials, and the workflow uses `pull_request` (not `pull_request_target`). Only npm's download cache is reused; node_modules and build output are not restored. New runs cancel older runs for the same ref, and each job has a 15-minute limit. Failed commands/test assertions fail their job; no continue-on-error or skip-on-missing-DB behavior is used. No deployment, publishing or production mutation is performed.

Before merging, obtain PR review and verify all three named checks are green for the current commit. The workflow does not itself enforce branch protection or merge review: repository rules must require these checks/review if enforcement is desired. This issue does not change repository rules or enable auto-merge. A green CI result validates current implemented checks; it does not imply the unimplemented PRD AC-01–AC-10 are complete. Local reproduction uses the commands listed above, with a dedicated test-admin URI for the database commands.

## Public pages (planned)

| Route                               | Usage                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `/`                                 | Landing, availability CTA, gallery, how-to-rent, FAQ, WhatsApp contact |
| `/products/standing-rotary-premium` | Approved product details, date and quantity selection                  |
| `/checkout`                         | Guest and fulfillment form, server price quote, Midtrans flow          |
| `/booking/[code]`                   | Booking code + WhatsApp protected status and payment summary           |

Admin routes include `/admin`, `/admin/reservations`, `/admin/calendar`, `/admin/inventory`, `/admin/payments`, `/admin/deliveries`, `/admin/returns`, `/admin/customers`, `/admin/expenses`, `/admin/reports` and `/admin/settings`. The backend serves business endpoints at `/api/*`; see [`docs/API.md`](docs/API.md).

## Core business guarantees

1. Rental date range uses `[rental_start, rental_end)` in `Asia/Jakarta` and is validated server-side.
2. Every active hold/reservation is assigned real inventory units atomically. Quantity two never partially succeeds.
3. Product-level PostgreSQL serialization plus conflict recheck protects concurrent checkout/Admin/maintenance writes.
4. A unit must be returned **and inspected/cleared** before a conflicting handoff becomes permissible.
5. Pending/failed browser callbacks never independently confirm a reservation. Backend verifies Midtrans payment.
6. Late verified payment without safe allocation is flagged `PAID_NEEDS_REVIEW` for operator resolution.
7. Rental receipts, refundable deposits, damage receipts and expenses remain separately traceable. Monetary values are integer IDR.
8. Admin permissions, session security and financial/status mutations are enforced by the backend and audited.

## Development and contribution workflow

- Start from a **GitHub Issue** referencing relevant PRD requirement IDs and acceptance criteria.
- Confirm dependencies; work on a dedicated branch, not directly on `main`.
- Keep the change reviewable, follow `AGENTS.md`, and add tests for affected critical invariants.
- Open a PR with results of testing and `Closes #<issue-number>`; do not merge without review.
- Update affected documentation when APIs, schema, architecture or approved business behavior changes.
- For planning-only tasks, create backlog issues **without** beginning feature implementation.

### Delivery phases from PRD

1. **Foundation:** FE/BE setup, PostgreSQL, admin auth, initial catalog/unit structure.
2. **Inventory and booking:** date overlap, atomic holds, checkout, booking lookup and concurrency tests.
3. **Payments:** Snap sandbox, verified webhook, expiration, reconciliation, DP/balance/refund records.
4. **Operations:** Admin reservations/calendar, handoff, per-unit return, damage, manual deposit.
5. **Finance and release:** expenses, cash report, mobile QA, security, backup/restore and production checks.

## Testing requirements

Target the source PRD's **AC-01 through AC-10**, including DB-backed concurrent last-unit checkout; adjacent periods; maintenance/damage; quantity-two atomicity; duplicate/late/forged webhook; Snap creation failures; manual payments; partial returns; deposits; and guest lookup/Admin access controls.

The implementation is **not launch-ready** until documented automated tests and manual mobile/browser review pass and all owner-dependent production settings are approved.

## Open owner decisions before production

Real rental price/deposit/extension fees, authorized product photos/specs, service regions and delivery rates, opening/handoff/return hours, same-day turnaround buffer, minimum booking lead time, payment/cancellation/refund policies, late-return/damage terms, official WhatsApp/domain and approved legal texts.

No live payment acceptance or unqualified public product assertions until these are complete. See [`docs/PRD.md`](docs/PRD.md) §12.

## External documentation

Frontend styling uses Tailwind CSS 4 via PostCSS. See [STYLING.md](docs/development/STYLING.md)
for setup, tokens, utility conventions, the deliberate omission of Preflight and
verification commands. Install development dependencies before frontend builds.

- [Next.js](https://nextjs.org/docs)
- [Express.js](https://expressjs.com/)
- [PostgreSQL](https://www.postgresql.org/docs/)
- [Midtrans Snap](https://docs.midtrans.com/docs/snap)
- [Midtrans HTTP notifications](https://docs.midtrans.com/docs/https-notification-webhooks)

This README is for planning and onboarding; update commands and operational details once the actual implementation is present and tested.
