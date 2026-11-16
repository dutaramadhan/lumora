# Agent Instructions — Lumora

These guidelines apply to all coding agents working in this repository.

## Product and source of truth

- **Business requirements:** [`docs/PRD.md`](docs/PRD.md) (derived from owner-provided PDF).
- **UI/UX:** [`docs/DESIGN.md`](docs/DESIGN.md). Some style tokens and component suggestions are explicitly proposed, not approved decisions.
- **System:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
- **Schema:** [`docs/DATABASE.md`](docs/DATABASE.md).
- **API:** [`docs/API.md`](docs/API.md).
- PRD wins on business behavior and acceptance criteria. If docs conflict, record the conflict and request owner decision before a behavior-changing implementation. Never silently resolve business ambiguity.

## Required stack and repo layout

- `fe/`: Next.js App Router + TypeScript, customer site and admin dashboard.
- `be/`: Express.js + TypeScript modular monolith for ALL business operations.
- PostgreSQL persistence; Midtrans Snap for rental payments; manually managed refundable deposits.
- Keep both applications within one repository. Avoid microservices, a second backend in Next.js, or new payment providers.
- Root docs remain under `docs/`; this file lives at repository root.

## Non-negotiable business invariants

1. Never double-assign the same unit to overlapping live allocations; implement PostgreSQL transaction locking and recheck.
2. All unit allocations (including Admin/manual) use the same allocation service and validation logic.
3. Every hold allocates all requested units or none. There is no business quantity cap per order beyond available stock.
4. Rental dates are half-open local dates `[start,end)` in `Asia/Jakarta`; timestamp instants stored in UTC.
5. Returning a unit is not enough: it must pass inspection and be serviceable before allocation to a later handoff.
6. Hold expiry is 30 minutes; provider payment verification is server-side.
7. A late verified payment cannot resurrect unsafe inventory: use `PAID_NEEDS_REVIEW` and Admin workflow.
8. Reservation status and net payment status are independent.
9. Money is stored as integer rupiah; actual deposits are liabilities, not rental receipts.
10. Real prices, policies, physical specifications and business contact details need owner approval; example PDF prices are not production defaults.

## Development workflow

1. Find or create the relevant GitHub Issue before coding. Check existing open/closed issues to avoid duplicates.
2. Issue should include PRD IDs, scope, AC, dependencies, test plan, priority/size and clear Definition of Done.
3. Prefer small vertical slices; split BE/FE issues where independent review or dependencies warrant it.
4. Use one branch per issue (`feat/<issue>-<short-name>`, `fix/<issue>-<short-name>`); do not commit directly to `main`.
5. Implement only scoped features; add/update relevant tests and docs.
6. Open PR with summary, test results, risk notes and `Closes #<issue-number>`; merging requires review and CI validation.
7. Do not create broad issue sets or modify external GitHub records without the task explicitly requesting that action.
8. Never mark incomplete functionality as done or claim tests have passed without running them.

## Engineering conventions

- Follow the existing repo lint/format/testing conventions when available. If uninitialized, set them up in a dedicated Foundation issue.
- TypeScript strict mode recommended for FE and BE, consistent API validation and stable error codes.
- `be/`: modules organized around domain (`auth`, `catalog`, `inventory`, `availability`, `reservations`, `payments`, `operations`, `finance`, `reports`). Controllers thin; services own business invariants; data access encapsulated.
- `fe/`: components, screens, hooks and API client separated. No inventory locks, payment verification or price authority in browser/Next.js Server Actions.
- Backend owns `/api/*`; use same public origin/reverse proxy to avoid unnecessary cross-origin credentials.
- Server-side RBAC; secure HttpOnly session cookies; CSRF protection for authenticated mutating requests; limit public lookup attempts.
- Redact secrets and personal identifiers in logs; enforce upload content type/size; include audit for admin financial/status commands.
- External provider requests need timeout, retry-safe design and reconciliation; do not issue provider calls while holding long DB locks.

## Tests required by risk

- Booking: invalid dates, overlap, maintenance, damaged/inactive, delayed return, multi-unit atomicity, simultaneous last-unit requests.
- Payment: duplicate checkout, failed Snap creation, malformed/forged/late/out-of-order webhooks, captured/settled provider states, expiry reconciliation, DP/final/refund/manual records.
- Operations: per-unit partial return, inspection gating, damaged blocks, deposit movement invariants.
- Security: public lookup privacy/rate limit, role boundaries, CSRF and validation.
- Align test coverage with PRD `AC-01` through `AC-10`; include database-backed concurrent integration tests.

## Documentation discipline

- Keep the original PRD, DESIGN, ARCHITECTURE, DATABASE, API and source PDF at `docs/`. Put guides created during development in `docs/development/`, with decision records and proposal assets in its `decisions/` and `proposals/` subdirectories. Update the development index and relative links; moving a document does not change its approval status or business authority.

- Update `docs/ARCHITECTURE.md` for architectural decisions, `docs/DATABASE.md` for schema/invariants and `docs/API.md` for contracts.
- Never overwrite product policy with a technical assumption. Track unresolved decisions in an issue and mark TODO/OPEN DECISION.
- Keep `/README.md` commands accurate with real package scripts; never promise run/test commands that do not yet exist.

## Definition of Done

- Acceptance criteria met; migration safe where relevant; race conditions and failure cases addressed; tests executed; docs updated; GitHub Issue referenced; review completed.
