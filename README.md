# Lumora

**Lumora** is an Indonesian web platform for renting standing rotary displays used for *lamaran*, *seserahan*, weddings and family events. Its MVP supports guest booking, date-based availability, Midtrans rental payments, and Admin/Owner operations from handoff through inspected return and deposit settlement.

> **Repository:** https://github.com/dutaramadhan/lumora  
> **Documentation status:** Design and technical planning are specified, but this document does **not** claim that the Next.js/Express.js applications have already been initialized or that any setup command has been verified against the current GitHub repository. Follow the implementation GitHub Issues to create and validate the actual code and scripts.

## MVP at a glance

- One catalog product, initially **two physical units**: `ROTARY-001` and `ROTARY-002`.
- Public website, product page, 0–2 unit availability, quantity 1–2 and **guest checkout** (no customer account).
- Atomic **30-minute holds**, verified Midtrans Snap payment for DP or full payment, and booking status by **code + WhatsApp**.
- Admin/Owner dashboard for bookings, calendar, manual transactions, maintenance, delivery/pickup, returns, inspection, damage, manual deposit, expenses and operational cash reporting.
- No double allocation for overlapping unit/date ranges, including concurrent requests and manual Admin bookings.

## Technology and repository layout

| Layer | Technology | Folder | Responsibility |
|---|---|---|---|
| Frontend | Next.js App Router, TypeScript | `fe/` | Customer site, checkout, Admin UI |
| Backend | Express.js, TypeScript, modular monolith | `be/` | REST API, auth, availability, allocation, booking, payment and business rules |
| Database | PostgreSQL | Backend-managed migrations | Transactional persistence and integrity |
| Rental payments | Midtrans Snap | Backend-integrated | Verified server-side payment processing |
| Deposit | Manual | Backend-managed audit records | Held/refunded/used money separate from revenue |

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
├── .gitignore                # To be created/maintained as required
└── .env.example              # To be created during environment setup
```

This is a **target**, not proof all paths are present in the remote repository.

## Documentation guide

Read in this order:

1. [`docs/PRD.md`](docs/PRD.md) — **business source of truth**; feature scope, BR/FR/PAY/DEP and AC-01–10.
2. [`docs/DESIGN.md`](docs/DESIGN.md) — visual direction (Indonesian, ivory/cream/gold, mobile-first) and interaction expectations. Detailed token values are **proposals**.
3. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system design, same-origin API, transaction/hold and provider workflow.
4. [`docs/DATABASE.md`](docs/DATABASE.md) — proposed PostgreSQL entities, indexes, status/monetary rules.
5. [`docs/API.md`](docs/API.md) — PRD-mandated routes and proposed JSON contracts.
6. [`AGENTS.md`](AGENTS.md) — permanent instructions for implementation agents, issue conventions and test obligations.

If documents disagree, the PRD controls business requirements; record a conflict rather than changing business policy by assumption.

## Local development (planned; verify against actual scripts)

The applications may not have been initialized. **Do not assume these commands currently work** until the Foundation Issues create the matching directories, package scripts and environment samples.

### Prerequisites

- Node.js supported LTS version (choose and pin the exact version in the Foundation issue).
- A compatible package manager (choose and pin: npm, pnpm or another supported tool).
- PostgreSQL local instance or isolated development database.
- Midtrans **sandbox** merchant credentials for payment integration; do not use production credentials locally.
- Optional container runtime if the team chooses a Docker-based local database.

### Proposed startup workflow after initialization

```bash
# Terminal 1: frontend
cd fe
npm install
npm run dev

# Terminal 2: backend
cd be
npm install
npm run dev
```

These are **suggested script names**, not verified current repository commands. If the chosen package manager or scripts differ, update this README during the relevant setup issue. Setup issues should establish reproducible migration, seed, lint, typecheck and test scripts.

### Environment configuration (to be defined in `.env.example`)

Configure keys **without committing actual values**. Recommended environment variables (names illustrative, not yet binding):

| Scope | Suggested variable | Purpose |
|---|---|---|
| Backend | `DATABASE_URL` | PostgreSQL connection URI |
| Backend | `PORT` | Internal Express port |
| Backend | `SESSION_SECRET` | Secure Admin session signing/encryption configuration |
| Backend | `MIDTRANS_SERVER_KEY` | Sandbox or production server secret (backend only) |
| Backend | `MIDTRANS_ENVIRONMENT` | Sandbox vs production |
| Backend | `BUSINESS_TIMEZONE` | Defaults to `Asia/Jakarta` |
| Frontend | `NEXT_PUBLIC_API_BASE_PATH` | Usually `/api` behind same-origin reverse proxy |
| Frontend | `NEXT_PUBLIC_MIDTRANS_CLIENT_KEY` | Only if required for the selected Snap integration style |

Do not expose server keys, database credentials or session secrets via `NEXT_PUBLIC_*`. Configure CSRF, session cookie policy, upload storage, origin/HTTPS and allowed webhook callback URL according to the implementation architecture.

### Database and seeds

- Create and run migration scripts as part of implementation tickets; no existing migration framework is assumed.
- Seed **one product** and **two unit codes** (`ROTARY-001`, `ROTARY-002`).
- Do **not** treat PRD example prices (`Rp850.000`, `Rp200.000` deposit, etc.) as approved commercial values.
- Do **not** publish fabricated physical dimensions/photos or accept live payments before business values/policies are approved.

## Public pages (planned)

| Route | Usage |
|---|---|
| `/` | Landing, availability CTA, gallery, how-to-rent, FAQ, WhatsApp contact |
| `/products/standing-rotary-premium` | Approved product details, date and quantity selection |
| `/checkout` | Guest and fulfillment form, server price quote, Midtrans flow |
| `/booking/[code]` | Booking code + WhatsApp protected status and payment summary |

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

- [Next.js](https://nextjs.org/docs)
- [Express.js](https://expressjs.com/)
- [PostgreSQL](https://www.postgresql.org/docs/)
- [Midtrans Snap](https://docs.midtrans.com/docs/snap)
- [Midtrans HTTP notifications](https://docs.midtrans.com/docs/https-notification-webhooks)

This README is for planning and onboarding; update commands and operational details once the actual implementation is present and tested.
