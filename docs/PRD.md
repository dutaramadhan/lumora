# Lumora — Product Requirements Document (PRD)

> **Status:** MVP specification, adapted from *PRD Platform Sewa Standing Rotary Hantaran*, v1.0, 20 September 2026 (uploaded PDF).  
> **Brand:** Lumora (project naming supplied by owner).  
> **Source of truth:** This document preserves the original product scope, rules and acceptance scenarios. Commercial values still require owner approval.  
> **Business timezone:** `Asia/Jakarta`.

## 1. Product overview

Lumora rents standing rotary displays for lamaran, seserahan, weddings and family events in Indonesia. The initial catalog contains **one product** and **two physical inventory units**, uniquely identified `ROTARY-001` and `ROTARY-002`. Customers can browse the product, check date-based availability, place a guest checkout and pay through **Midtrans Snap**. Admin/owner manage allocation, delivery or pickup, returns, inspections, deposits, expenses and cash summaries.

**Primary invariant:** never allocate the same physical unit to two conflicting active reservations. Date availability is not inferred from a single `AVAILABLE` flag.

### Success criteria

- Availability accurately shows **0, 1, or 2** available units; concurrent competing checkouts cannot double-allocate.
- Reservations become `CONFIRMED` only after backend-verified provider payment or documented/authorized manual processing.
- Each physical unit has traceable booking, handoff, return, inspection and deposit history.
- Rental cash receipts and refundable deposits remain separate; finance reports show outstanding balances and expenses.

## 2. MVP scope

### Included

- Public landing page, one product catalog, authentic product photos and package contents, availability search, quantity limited by available stock, guest checkout and booking lookup via code + WhatsApp.
- Atomic 30-minute unit holds, Snap payment for DP or full amount, verified webhook, payment expiry/reconciliation and booking status.
- Role-based Admin and Owner dashboard; manual/WhatsApp reservations using identical inventory checks; calendar and inventory/maintenance.
- Delivery/pickup, per-unit handoff and return, inspections and damage tracking; manual security-deposit collection and settlement.
- Manual payments, expense recording, operational cash summaries and audit trail.

### Excluded from this version

Customer accounts, vouchers/promotions, decoration packages, branches, WhatsApp Business API, automatic reminders, a second gateway, accrual accounting, taxes, PDF invoices, automatic refunds and courier management.

## 3. Users and access

| Role | Capabilities | Boundaries |
|---|---|---|
| Customer | Browse, check availability, guest checkout/pay, view booking via code and WhatsApp | No account; cannot see other customers' data |
| Admin | Reservations, manual payment records, delivery/returns, damage, deposit | Cannot change owner-only pricing/settings/reports without permission |
| Owner | All Admin functionality, product, pricing, users, finance reports, settings | Significant actions audited |

## 4. Customer journey

1. View `/` or product detail; choose start/end dates, quantity and fulfillment (delivery or pickup).
2. Server returns provisional availability and authoritative price; customer provides name, WhatsApp, optional email, event date, notes and delivery details if applicable.
3. Express backend allocates **specific units atomically**, creates `AWAITING_PAYMENT`, and holds them for **30 minutes**.
4. Backend requests a Midtrans Snap transaction with an aligned expiry; frontend displays Snap flow.
5. Backend verifies payment via signed webhook or provider Status API. Valid initial DP/full payment can transition reservation to `CONFIRMED` only while allocation remains safe.
6. Customer accesses booking status; operations progress via preparation, handoff, return, inspection and deposit settlement.

**Alternatives:** abandon payment → `EXPIRED` and release hold; WhatsApp-origin booking → Admin enters manual reservation; late payment after allocation release → `PAID_NEEDS_REVIEW` and operator intervention, never silent reallocation.

## 5. Business requirements

### Inventory and period rules (BR-01 to BR-08)

- **BR-01:** Rental period is a local-date half-open interval **`[rental_start, rental_end)`**. End must be after start. For daily-price packages, renters may select any valid period subject to stock and operational rules. Persist technical instants in UTC.
- **Owner clarification — 17 November 2026 (#166):** A package has a description and one daily price per unit. The quote uses daily price × inclusive usage days × units. Customers browse packages in the catalog and reserve on a separate booking page. Prior approved duration tariffs and reservation snapshots keep their original meaning.
- **Owner clarification — 5 November 2026:** Customers can select a single usage day or an inclusive range of usage days. A 5 November-only rental is one day, encoded as `[2026-11-05,2026-11-06)`; usage from 5 through 8 November is four days, encoded as `[2026-11-05,2026-11-09)`. UI labels must distinguish the last day used from the exclusive API end date. This does not approve return/handoff hours, turnaround buffers, a maximum duration or actual duration rates.
- **BR-02:** Overlap iff `requested_start < existing_end AND requested_end > existing_start`. Active holds block; cancelled/expired reservations do not block.
- **BR-03:** Inactive/damaged units and overlapping maintenance are unavailable. A unit's global condition alone is insufficient for date availability.
- **BR-04:** A unit not returned **and inspected** remains unavailable for subsequent handoff, even after its scheduled rental end. Schedule changes and early returns re-evaluate eligibility in a transaction.
- **BR-05:** Backend chooses concrete units during hold; allocation is all-or-nothing for every quantity (#154, owner decision).
- **BR-06:** Serialize competing hold, admin booking and maintenance creation using DB transaction locking and re-check overlap before commit. For last-unit contention, exactly one checkout succeeds.
- **BR-07:** Success payment received after reservation expiry or unsafe reallocation must become `PAID_NEEDS_REVIEW`, not `CONFIRMED`.
- **BR-08:** End-day reuse and preparation/transport buffer require owner confirmation. Default half-open behavior applies **only after operational hours are approved**.

### Pricing and cancellation (BR-09 to BR-11)

- **BR-09:** Backend calculates and snapshots subtotal, delivery, any authorized adjustment, rental total, DP, outstanding and deposit; subsequent price edits do not alter existing bookings.
- **BR-10:** Default DP **50%** of rental total, rounded **up** to whole rupiah, or full payment. Balance collection creates a distinct payment with a unique provider order ID.
- **BR-11:** Admin records cancellation reason and applicable published policy; cancelled booking releases future allocation but **does not** automatically mark payment refunded.

### State model

- Reservation: `AWAITING_PAYMENT → CONFIRMED / EXPIRED / CANCELLED`; `CONFIRMED → PREPARING → READY → ON_RENT → RETURNED → COMPLETED`; eligible cancellation from `CONFIRMED`, `PREPARING`, `READY` requires reason. Some operational statuses may be skipped for pickup as allowed by business workflow.
- Payment: `PENDING → PAID / FAILED / EXPIRED / CANCELLED`; verified refunds lead to `REFUNDED / PARTIALLY_REFUNDED`; `PAID_NEEDS_REVIEW` tracks legitimate payments with unsafe allocation.
- Unit condition: `GOOD / MINOR_DAMAGE / DAMAGED`; operational movements are separate logs.
- Deposit: `NOT_COLLECTED → HELD → REFUNDED / PARTIALLY_USED / FULLY_USED` with amounts and evidence.
- Derived reservation payment state: `UNPAID / PARTIALLY_PAID / PAID / OVERPAID` from **net paid amount after verified refunds**. This is independent of operational reservation state.

**Owner clarification — 9 November 2026:** PICKUP may be handed over directly from CONFIRMED or PREPARING (skipping remaining PREPARING/READY), as well as from READY. Verified net rental payment at least the agreement's DP snapshot is sufficient; full rental balance is not required at handover. Actual deposit remains separate and physical eligibility/return/inspection gates are unchanged. This does not approve operating-hour, buffer, early/late handoff or other unresolved launch policies.

## 6. Customer website (FR-01 to FR-06)

| Route | Required experience |
|---|---|
| `/` | Hero with real image, value proposition, availability CTA, benefits, gallery, how-to-rent, FAQ, WhatsApp contact |
| `/products/standing-rotary-premium` | Product photos, package contents and pricing, terms, deposit, dates, quantity, book CTA |
| `/checkout` | Guest and event details, fulfillment, live final-price summary, terms consent, DP/full selection, pay CTA |
| `/booking/[code]` | Protected code + WhatsApp lookup; status timeline, rental dates, quantity/unit summary, money paid/outstanding, settlement instructions, Admin contact |

- **FR-01:** Availability returns 0–2 units; rejects invalid period and request above stock. Search is advisory, not a hold.
- **FR-02:** Owner maintains public product copy and photos, package contents and prices, service area and deposit. Owner decision (#158): separate product specifications are removed from the editor and public pages. Customers consult each package for included items. Never derive physical claims from reference photos.
- **FR-03:** Require full name, WhatsApp, event date, fulfillment and terms acceptance. Delivery requires address and preferred time; show costs before payment. Email and event notes are optional (owner clarification, 4 November 2026, issue #18).
- **FR-04:** Public lookup uses booking code **and** normalized WhatsApp, generic mismatches, and rate limiting; only scoped booking data returned.
- **FR-05:** Indonesian, mobile-first, ivory/cream/warm-white with restrained gold, dark-brown text, serif headings and sans-serif body; navigation Beranda, Produk, Cara Sewa, Galeri, FAQ, Kontak; CTA “Pesan Sekarang”.
- **FR-06:** Clear empty/pending/error states; never label payment final solely from a browser callback.

## 7. Admin dashboard (FR-07 to FR-12)

| Route | Minimum scope |
|---|---|
| `/admin` | Available today, on-rent units, future bookings, pending payments, monthly rental receipts, today's handoffs/returns |
| `/admin/reservations` | List/filter/detail, timeline, manual booking, safely edit dates, cancel with reason |
| `/admin/calendar` | Month view by booking/customer/unit/date/status; maintenance blocks |
| `/admin/inventory` | Two seed units, condition, pictures, maintenance schedule, rental/damage history |
| `/admin/payments` | Gateway/manual payments, outstanding, important webhook history, reconciliation |
| `/admin/deliveries`, `/admin/returns` | Fulfillment and per-unit handoff/return inspection |
| `/admin/customers` | Normalized contacts and booking history |
| `/admin/expenses` | Expenses by required categories |
| `/admin/reports` | Actual receipts, damage receipts, expenses, outstanding, deposit liability, **operational cash surplus** |
| `/admin/settings` | Owner-managed price, deposit, service area, operation rules, user access |

- **FR-07:** Manual booking uses same allocation rules; manual payment stores amount, method, reference/evidence, time, actor. Owner-only unpaid override needs recorded approval/reason.
- **FR-08:** Prepare/ready, delivery/pickup, actual handoff/recipient/evidence, rent and return logs; release only after good inspection.
- **FR-09:** Quantity 2 returns are **per unit**; reservation `RETURNED` only after all complete. Individually cleared units can become available independently subject to scheduling and condition.
- **Owner clarification (#58):** Admin or Owner manually marks the reservation `COMPLETED` after every assigned unit has returned and been inspected. Pending repairs and outstanding charges do not prevent completion. Physical clearance, rental balances, and deposit settlement follow their own rules.
- **FR-10:** Record damage detail, evidence, estimated/final charge and review/repair state; unsafe damage blocks allocations.
- **FR-11:** Normalize WhatsApp; protect customer access by role.
- **FR-12:** Expense categories maintenance, repair, cleaning, transport, decoration, marketing, other. Cash reporting must distinguish revenue vs deposit liability; surplus is **not accounting profit**.

## 8. Payment and deposit (PAY-01 to PAY-06; DEP-01 to DEP-03)

- **PAY-01:** Persist reservation and hold atomically **before** creating Snap payment; compensate safely if provider creation fails; checkout idempotency key prevents double-click duplicates.
- **PAY-02:** Public HTTPS webhook validates signature or provider Status API and compares merchant, order, amount and state. Persist bounded event/audit record; retry safely.
- **PAY-03:** `PENDING` never confirms; verified `settlement`/eligible `capture` does, subject to fraud/provider rules and safe inventory. Never regress terminal state due to late callbacks.
- **PAY-04:** Unique order ID per attempt and safe handling of duplicates/out-of-order notifications, using provider transaction ID where available.
- **PAY-05:** Reconcile overdue pending attempts via provider before expiry/release; mismatches visible to Admin; late verified money without safe allocation requires review/refund/rebook workflow.
- **PAY-06:** Balance payment = new payment attempt. Refund operations are explicitly initiated and verified; reservation cancellation ≠ payment refund.
- **DEP-01:** Deposit collected **manually before handoff**, recording amount/method/date/evidence/operator; an expected deposit is not automatically held.
- **DEP-02:** After inspection, record damage withheld and amount refunded; `used + refunded <= received`; excess damage becomes a separate receivable.
- **DEP-03:** Journal-like cash movements for deposit received/used/refunded, all positive amounts, actors and evidence. Held deposit is **not rental income**.

**Illustrative only, not approved rates:** rental Rp850,000 + delivery Rp100,000 = Rp950,000; 50% DP Rp475,000; refundable deposit Rp200,000. Do **not** seed these as real prices.

## 9. Data, API and security

Canonical entities: `User`, `Customer`, `Product`, `InventoryUnit`, `MaintenanceBlock`, `Reservation`, `ReservationUnit`, `Payment`, `PaymentEvent`, `Deposit`, `DepositMovement`, `Delivery`, `ReturnItem`, `Damage`, `Expense`, `ActivityLog`. Detailed suggested schema is in [DATABASE.md](DATABASE.md).

Minimum backend APIs: `GET /api/products/:slug`, `GET /api/availability`, `POST /api/reservations/checkout`, `POST /api/payments/:reservationId/final`, `POST /api/webhooks/midtrans`, `POST /api/booking/lookup`, and role-protected `/api/admin/*`. Detailed contracts in [API.md](API.md).

Implementation: Next.js + TypeScript in `fe/`; Express.js + **TypeScript** in `be/` (per PRD §7.3); PostgreSQL; single-origin `/api` reverse proxy; admin HttpOnly secure cookie session with CSRF protection; server-side authorization, password hashing, TLS, scoped lookup, upload constraints, structured audit, timeout/retry and backup/restore verification. Monetary amounts are **integer rupiah**, not floats.

## 10. MVP acceptance criteria

| ID | Test | Expected result |
|---|---|---|
| AC-01 | No bookings; valid dates | Availability equals eligible stock; a request for all available units can succeed atomically |
| AC-02 | One/both units unavailable | Availability 1/0; excess quantity rejected with 409 |
| AC-03 | Adjacent dates, maintenance, damaged | `[start,end)` semantics; blocked units excluded |
| AC-04 | Two concurrent checkouts for last unit | Only one hold succeeds |
| AC-05 | Provider pending/success/fail/expire | Correct payment + booking transitions; browser does not self-confirm |
| AC-06 | Duplicate/late/forged webhook | No duplicate money; invalid rejected; late unsafe payment flagged for review |
| AC-07 | Duplicate checkout / Snap creation failure | Idempotent; no indefinitely orphaned hold |
| AC-08 | DP, final, refund, manual payment | Unique order IDs, correct balance, separate records, audit |
| AC-09 | Partial return of two units, damage | Cleared unit usable; damaged blocked; actual deposit amounts settled |
| AC-10 | Correct/wrong lookup, Admin access | No customer leak; rate limit; auditable admin changes |

### Definition of launch-ready

- Sandbox customer booking→verified `CONFIRMED` tested, including expiry and webhook retries.
- Admin booking/calendar/handoff/return/deposit/cash reports work.
- AC-01 to AC-10 covered by relevant automated tests + mobile-browser verification.
- Owner approves live prices/terms; business-owned permitted images; production secrets; backups/restores; payment mismatch handling.

## 11. Delivery phases

1. Foundation: Next.js/Express.js/PostgreSQL, admin auth, schema, catalog/inventory and basic content.
2. Inventory + booking: date availability, transaction locks, holds, checkout, status and concurrency testing.
3. Payments: Snap sandbox, callbacks, expiry, reconciliation, DP and final balance.
4. Operations: dashboard, calendar, manual bookings, handoff, returns, damage and deposit.
5. Finance + release: expenses, cash reports, mobile QA, production readiness and recovery tests.

## 12. Decisions requiring owner approval before go-live

| Topic | Missing approved values |
|---|---|
| Product | Actual photos, dimensions, tiers, material, lighting/features, rental prices and extensions, deposit, delivery charge/areas |
| Scheduling | Handoff and return hours, booking lead time, transport/cleaning buffer, cross-day/late return policy, end-date reuse |
| Payments | Final DP settings, final balance deadline, provider methods, cancellation/refund policy, forfeiture conditions |
| Operations | Deposit collection/return time, damage policy, inspection evidence, overdue-payment escalation |
| Identity | Domain, official WhatsApp/email, Midtrans owner, business bank details, approved privacy and rental terms |

Keep missing values empty or **clearly flagged development placeholders**. Disable real payment acceptance until the mandatory settings are approved.

## 13. Documents and traceability

- [DESIGN.md](DESIGN.md): visual and interaction specifications (PRD-derived, with design proposals clearly marked).
- [ARCHITECTURE.md](ARCHITECTURE.md): engineering architecture and critical allocation behavior.
- [DATABASE.md](DATABASE.md): proposed physical data model + invariant checklist.
- [API.md](API.md): proposed request/response contracts derived from the minimum routes.
- [`../AGENTS.md`](../AGENTS.md): requirements for autonomous agents and GitHub issue workflow.

**Original source:** user-provided PDF *PRD Platform Sewa Standing Rotary Hantaran*, 10 pages, v1.0 dated 20 September 2026. This Markdown is a structured adaptation, not a verbatim reproduction of the page layout.
