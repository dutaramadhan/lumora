# Lumora — Unified UI/UX Design Specification

> **Version:** 2.0 — consolidated design draft  
> **Product:** Lumora — Standing Rotary Hantaran Rental Platform  
> **Frontend:** Next.js App Router + TypeScript, in `fe/`  
> **Backend:** Express.js + TypeScript, in `be/`  
> **Primary interface language:** Indonesian  
> **Status:** Design specification for implementation planning; commercial/brand assets and several advanced product-management flows require owner approval.

## 0. Purpose, sources, and decision boundaries

This document **merges** the previous Lumora `DESIGN.md` (derived from the supplied *PRD Platform Sewa Standing Rotary Hantaran*, version 1.0 dated 20 September 2026) with the user-supplied *Hantaran by Rona Design Specification*, version 1.1. The newer specification contributes more detailed UI patterns and behaviors; **Lumora** is the actual project/brand name. No reference to *Hantaran by Rona* is intended as the website's public brand.

**Sources of truth and conflicts:**

1. [`PRD.md`](PRD.md) controls business scope, statuses, inventory allocation, payments, and MVP requirements.
2. This document controls *proposed UI/UX presentation* within PRD constraints.
3. [`ARCHITECTURE.md`](ARCHITECTURE.md), [`DATABASE.md`](DATABASE.md), and [`API.md`](API.md) control the proposed system boundaries, persistence, and API details; discrepancies should become GitHub Issues, not silent changes.
4. [`../AGENTS.md`](../AGENTS.md) controls coding-agent workflow.

**Requirement classification used below:**

- **[PRD]** — requirement explicitly derived from the accepted PRD; implement for MVP.
- **[Design proposal]** — design recommendation that can be refined without changing business rules.
- **[Needs approval]** — business/product decision not finalized in the PRD.
- **[Post-MVP candidate]** — additional design detail that should not silently expand MVP scope.

> **Owner clarification — checkout notes:** On 4 November 2026 the owner confirmed in the development chat that event notes are optional, tracked by [issue #18](https://github.com/dutaramadhan/lumora/issues/18). PRD §6 FR-03 is synchronized with §4.6 below and the optional notes field in DATABASE/API. This resolves only notes requiredness; other commercial and operational decisions remain open.

**MVP boundary:** one catalog product, initially two physical units `ROTARY-001` and `ROTARY-002`. Checkout is guest checkout. Customer accounts, promos/vouchers, additional branches, automated WhatsApp Business messages, and a second payment provider are outside MVP. Do not treat UI mockups as authorization to add these features.

---

## 1. Brand and communication direction

### 1.1 Brand identity

- **Brand:** Lumora.
- **Descriptor [Design proposal]:** “Sewa Standing Rotary untuk Hantaran & Seserahan”.
- **Tagline [Needs approval]:** “Momen Istimewa, Tampilan Berkesan.” (Illustrative only; do not deploy as approved brand copy without owner sign-off.)
- **Personality:** elegant but not excessively luxurious, warm, trustworthy, modern, and approachable.
- **Voice:** clear, courteous Indonesian; address customers as **“Anda”**. Avoid unfounded superiority claims such as “nomor satu” or “paling terbaik”.
- **Tone for critical information:** direct and precise on price, availability, deposit, payment deadlines, return obligations, and cancellation rules.

Illustrative product copy:

- “Pilih tanggal acara Anda untuk melihat ketersediaan.”
- “Tersisa 1 unit untuk periode ini.”
- “Unit ditahan selama 30 menit setelah pemesanan dibuat.”
- “Pembayaran sedang diverifikasi. Kami akan memperbarui status pesanan Anda.”
- “Pembayaran telah diverifikasi dan pesanan Anda dikonfirmasi.” — **only** when the Express.js backend actually reports `CONFIRMED`.

### 1.2 Logo direction [Design proposal / Needs approval]

Use a restrained **Lumora** wordmark as the primary brand mark; do not reuse the former “Hantaran by Rona”, `HR`, or `R` monograms. Preferred treatments:

1. Horizontal `Lumora` wordmark for website header.
2. Stacked lockup for social profile and packaging.
3. Small `L` or abstract rotation/stacked-platform icon for favicon.
4. Single-color dark and reversed white versions.
5. A subtle warm-gold variant on a light background where legibility is adequate.

Keep the typography simple and readable; avoid excessive crowns, floral ornaments, bright metallic gradients, and visually heavy decoration. A **Javanese-script accent** may be explored in the logo system, but must be reviewed for correct lettering, font rendering, and final layout before use.

**Brand assets are not provided by this Markdown document.** Do not improvise a finalized logo or assume commercial rights to externally sourced images/fonts.

### 1.3 Approved content versus placeholder content

- Use **real photos of the actual Lumora inventory**, showing full product, close-ups, lighting, scale, and real event use. [PRD]
- The screenshot in the source PRD is **internal reference only**, not an approved/public product image. [PRD]
- Do not infer product dimensions, number of levels, materials, lighting, electric mechanism, or included decorations from a reference photo. [PRD]
- Do not present sample prices, services, testimonials, or specifications as real commercial facts.
- Do not display customer testimonials unless genuine consented reviews exist.
- All product photos need meaningful alt text; decorative flourishes use empty alt text.

---

## 2. Visual system

The detailed palette below is adopted as the **consolidated design proposal**, replacing the earlier approximate token examples in the PRD-derived `DESIGN.md`. The PRD requires *warm ivory/cream/white, light gold accents, dark-brown text, serif headings and sans-serif body text*; it does **not** fix exact hexadecimal values.

### 2.1 Color tokens [Design proposal]

| Token | Hex | Use |
|---|---|---|
| `background` | `#FCFAF6` | Main warm-white page |
| `surface` | `#FFFFFF` | Cards, forms, tables, dialogs |
| `surface-soft` | `#F5EFE6` | Alternate sections and subtle highlights |
| `primary` | `#4A3428` | Primary buttons, headings, dark surfaces |
| `primary-hover` | `#35241C` | Primary-button hover |
| `accent` | `#B99152` | Small gold accents and highlights |
| `accent-soft` | `#EADDC7` | Selected/quiet accent backgrounds |
| `text` | `#2A2522` | Primary text |
| `text-muted` | `#746A63` | Secondary text |
| `border` | `#E5DED5` | Inputs, cards and separators |
| `success` | `#326B4F` | Available, verified paid, completed |
| `warning` | `#A56824` | Payment pending and preparation |
| `danger` | `#A3443E` | Error, unavailable, cancelled, damaged |
| `info` | `#406985` | Informational message |

**Gold is an accent**, not the dominant UI color. Do not use gold for lengthy text or every divider. Test actual text/background combinations against WCAG 2.2 AA contrast objectives; a design token is not automatically accessible in every pairing.

```css
:root {
  --color-background: #fcfaf6;
  --color-surface: #ffffff;
  --color-surface-soft: #f5efe6;
  --color-primary: #4a3428;
  --color-primary-hover: #35241c;
  --color-accent: #b99152;
  --color-accent-soft: #eaddc7;
  --color-text: #2a2522;
  --color-text-muted: #746a63;
  --color-border: #e5ded5;
  --color-success: #326b4f;
  --color-warning: #a56824;
  --color-danger: #a3443e;
  --color-info: #406985;
  --radius-input: 10px;
  --radius-customer-card: 16px;
  --radius-admin-card: 10px;
  --shadow-soft: 0 12px 32px rgb(53 36 28 / 8%);
}
```

### 2.2 Typography [Design proposal]

- Heading/display: **Cormorant Garamond**, fallback `Georgia, serif`.
- Interface/body: **Inter**, fallback `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`.
- Confirm font hosting and licensing before production use.

| Role | Desktop | Mobile | Recommended weight |
|---|---:|---:|---:|
| Hero title | 64 px | 42 px | 600 |
| Page title | 44 px | 34 px | 600 |
| Section title | 34 px | 28 px | 600 |
| Card title | 22 px | 20 px | 600 |
| Body large | 18 px | 17 px | 400 |
| Body | 16 px | 16 px | 400 |
| Label | 14 px | 14 px | 600 |
| Caption | 13 px | 13 px | 400 |

Use a readable line-height and generally aim for 55–75 characters per line in long explanation blocks. Sizes are starting points; inspect actual typography in small-screen layouts before finalizing.

### 2.3 Layout, spacing, shape [Design proposal]

- Base unit: **4 px**; common spacings `8, 12, 16, 24, 32, 48, 64, 96 px`.
- Customer content max width: approximately **1200 px**, with responsive side gutters.
- Customer cards: **16 px** corner radius; admin cards and tables: **10 px**.
- Inputs/buttons: **10–12 px** radius and touch targets at least **44 × 44 px** where applicable.
- Soft shadows; rely on subtle borders for most visual hierarchy.
- Generous whitespace on marketing pages, higher information density on admin screens.

### 2.4 Motion [Design proposal]

- Control transitions: ~150–200 ms.
- Optional section fade/entrance: ~250–350 ms.
- Respect `prefers-reduced-motion`.
- Avoid autoplay hero video, constant rotating displays, distracting parallax, and animated payment “success” without verified backend status.

---

## 3. Information architecture and route scope

### 3.1 Customer routes

| Route | Purpose | Scope |
|---|---|---|
| `/` | Hero, availability prompt, product story, how-to, gallery, FAQ, contact | **[PRD]** |
| `/products/standing-rotary-premium` | Actual product detail, terms, date/quantity, book CTA | **[PRD]** |
| `/checkout` | Guest data, event, fulfillment, verified price, DP/full payment | **[PRD]** |
| `/booking/[code]` | Protected guest booking lookup and timeline | **[PRD]** |
| `/products` | Generic public catalog list | **[Design proposal; not required for initial single-product MVP]** |
| `/cara-sewa`, `/galeri`, `/faq`, `/kontak` | Dedicated content pages | **[Design proposal]** — homepage anchors may be sufficient for MVP |
| `/syarat-sewa`, `/kebijakan-privasi` | Published terms and privacy information | **[PRD content obligation; separate routes proposed]** |

Navigation: **Beranda · Produk · Cara Sewa · Galeri · FAQ · Kontak** with one visible primary CTA **Pesan Sekarang**. Do not let proposed extra routes delay the core guest checkout flow.

### 3.2 Admin routes

| Route | Main function | Scope |
|---|---|---|
| `/admin` | KPI and today's operational actions | **[PRD]** |
| `/admin/reservations` | List, filters, detail, manual booking, reschedule/cancel | **[PRD]** |
| `/admin/calendar` | Month calendar, per-unit booking and maintenance blocks | **[PRD]** |
| `/admin/inventory` | Physical units, maintenance, condition and usage history | **[PRD]** |
| `/admin/payments` | Gateway/manual payments, outstanding and reconciliation | **[PRD]** |
| `/admin/deliveries` | Delivery/pickup preparation and handover records | **[PRD]** |
| `/admin/returns` | Per-unit return, inspection and damage records | **[PRD]** |
| `/admin/customers` | Customer profiles and rental history | **[PRD]** |
| `/admin/expenses` | Operational expense entry | **[PRD]** |
| `/admin/reports` | Cash-focused reporting and deposits | **[PRD]** |
| `/admin/settings` | Owner-only or permission-scoped commercial/operational settings | **[PRD]** |
| `/admin/products`, `/admin/products/new`, `/admin/products/[productId]` | Product content management UI | **[PRD owner-managed product; detailed editor route structure proposed]** |

Do not imply that a future multi-product business is required for MVP. A small editor for the one published product may be sufficient initially.

---

## 4. Customer website specifications

### 4.1 Header and navigation

**Desktop:** Lumora wordmark left, navigation center/right, prominent `Pesan Sekarang` on the far right; optional sticky state after hero. **Mobile:** brand left, accessible menu button right, navigation in a focus-managed sheet with visible CTA. Ensure keyboard and screen-reader navigation.

### 4.2 Homepage `/`

Recommended sections:

1. **Hero:** one compelling real inventory photo, concise description, primary `Cek Ketersediaan`, secondary `Lihat Produk`.
2. **Quick availability checker:** visible without excessive scrolling.
3. **Product introduction:** actual offering and owner-approved details.
4. **Reasons to rent:** factual benefits only.
5. **Cara sewa:** choose dates → enter booking details → verify payment → delivery/pickup → return/inspection → deposit settlement.
6. **Gallery:** licensed images of real Lumora units.
7. **Genuine testimonials (optional):** show only if verified and permissioned.
8. **FAQ:** terms, delivery, jaminan, payment, cancellation.
9. **Final CTA:** book or contact official WhatsApp.
10. **Footer:** links to terms/privacy and confirmed contact information.

**Hero copy is a draft, not owner-approved branding.** Example:

> **Sewa Standing Rotary Hantaran**  
> **Tampilan Berkesan untuk Momen Istimewa**  
> Standing rotary untuk menampilkan hantaran saat lamaran, seserahan, dan pernikahan Anda.  
> [Cek Ketersediaan] · [Lihat Produk]

Use a controlled mobile image crop so the actual standing rotary remains visible; avoid busy image collages and simulated product imagery masquerading as reality.

The editorial homepage (#156) uses a split display hero, compact booking form, divided trust list and product showcase. It uses Cormorant Garamond and DM Sans with a scoped warm cream, muted gold and brown palette. Approved photos retain priority. When no photo is published, an abstract Lumora stationery composition fills the hero and a compact gallery message explains the missing media. See [PUBLIC_CATALOG.md](development/PUBLIC_CATALOG.md#editorial-homepage-156).

### 4.3 Product catalog `/products` [Design proposal]

If a separate catalog is implemented, show only publicly publishable products, including photo, name, short description, rental price basis, separate deposit information, and an availability/detail action.

States: loading skeleton; populated grid; “Belum ada produk yang tersedia”; recoverable error. **Draft or archived items must never leak through public API responses or metadata.** Product publication states `DRAFT`, `PUBLISHED`, `ARCHIVED` are a **design proposal**, not statuses mandated by the MVP PRD. Track corresponding API/database design decisions explicitly before implementation.

### 4.4 Availability checker [PRD]

**Implemented frontend #34:** [CUSTOMER_AVAILABILITY.md](development/CUSTOMER_AVAILABILITY.md) records the shared homepage/product form, typed #30 client and state/accessibility tests. Owner-confirmed usage labels are **Tanggal acara** for Satu hari, or **Tanggal mulai / Tanggal terakhir dipakai** for Beberapa hari; the last day is included and normalized to the API's exclusive end. A duration helper explains the calendar-day count. No checkout or production scheduling approval is implied.

Recommended placement: raised card slightly overlapping the hero on larger screens, ordinary stacked card below the hero on mobile.

**Fields:** rental start date, rental end date, quantity (positive whole number), optional fulfillment preview if price relevant. Product can be omitted or preset for the single-product MVP.

| State | Customer message / UI |
|---|---|
| Initial | “Pilih tanggal untuk melihat ketersediaan.” |
| Loading | “Memeriksa ketersediaan…” + progress state |
| Available (2) | “2 unit tersedia untuk periode ini.” |
| Limited (1) | “Tersisa 1 unit untuk periode ini.” |
| Unavailable (0) | “Belum ada unit tersedia untuk periode ini.” + select another period; do not imply all units were booked when maintenance/condition/inspection may block them |
| Invalid | Explain date/duration/quantity failure by field |
| Request conflict | Show backend `409`, invite retry or different date |
| Unexpected error | Recovery message and retry affordance |

**Business invariants:**

- `rental_start` inclusive, `rental_end` exclusive (`[start,end)`), local dates in `Asia/Jakarta`. [PRD]
- Date range must have `end > start`; duration limitations, handoff windows, and buffers depend on owner-approved configuration. [PRD]
- Availability is **informational**, not a hold. The backend alone atomically selects physical units at checkout. [PRD]
- Unit condition, maintenance, current holds, ongoing rental and pending inspection influence availability. Do not infer availability from a global `AVAILABLE` label. [PRD]

### 4.5 Product detail `/products/standing-rotary-premium` [PRD]

**Desktop:** two-column layout: image gallery (large image + thumbnails) and key buying facts (name, price, deposit, date range, quantity, CTA). **Mobile:** natural single-column flow, legible pricing, no overlapping sticky controls.

Show published package contents and exact-duration tariffs alongside rental planning. Keep deposit, delivery, terms, and gallery information available where applicable.

Never fill the site with example product dimensions such as “180 cm”, “5 tingkat”, or “LED” unless owner confirms those actual specifications. If not confirmed, hide the field or display a legitimate “informasi belum tersedia” state rather than fabricating it.

### 4.6 Checkout `/checkout` [PRD]

**Implemented frontend #35:** [CUSTOMER_CHECKOUT.md](development/CUSTOMER_CHECKOUT.md)
documents the responsive guest form, inclusive date selection, authoritative
quote/terms consent, WIB delivery input and explicit same-key retry after an
uncertain response. Current public checkout remains gated pending payment and
scheduling integration; no simulated payment confirmation is shown.

**Desktop:** main form ~60%; sticky price summary ~40%. **Mobile:** single-column form, collapsible or visible summary near top; optional sticky action must not obscure errors or terms.

Form sections:

1. Data pemesan: full name and normalized WhatsApp required; email optional.
2. Detail acara: event date and optional notes.
3. Periode sewa: start/end/quantity review.
4. Pemenuhan: delivery or self-pickup; delivery requires address and preferred time, and delivery charge shown *before* payment.
5. Rincian biaya: rental subtotal, delivery, approved discount (if any), **rental total**, **payment due now**, remaining balance, and **refundable security deposit shown separately**.
6. Payment choice: DP (default 50% of rental total, **rounded up to integer rupiah**) or full rental payment, unless approved configuration changes it.
7. Required agreement to current owner-approved rental/cancellation terms.
8. Submit payment via backend-generated Midtrans Snap token/redirect.

**Interaction rules:**

- Server calculates and snapshots authoritative prices; frontend may show estimates but must replace them with confirmed server quote before payment.
- Checkout request must have a stable idempotency key so double clicks do not create duplicate bookings. Disable submit while processing *and* rely on backend idempotency.
- Once backend creates a reservation, show the actual `hold_expires_at` (target **30-minute hold**). Never imply browsing availability alone reserved anything.
- Midtrans popup/redirect callback does **not** make a booking `CONFIRMED`; backend webhook/status verification does.
- Handle failed Snap creation and expiring holds with explicit retry/recheck paths; never promise inventory is reserved when it is not.
- Jaminan is manual and separate from rental payment, pending actual collection by admin.

### 4.7 Booking status `/booking/[code]` [PRD]

**Implemented frontend #36:** [CUSTOMER_BOOKING.md](development/CUSTOMER_BOOKING.md) documents
paired lookup, inclusive usage dates, a current-status stage guide and private
session lifecycle. The present API supplies no activity history or current
financial/review state; the UI explicitly shows unavailable values until the
owning backend integrations exist, without inventing completed events or balances.

Require booking code **plus normalized WhatsApp verification** when opening a new booking session. Incorrect combinations receive a generic response; rate limit attempts. Do not expose customer details from a booking code alone. After successful verification, show only relevant customer-facing data.

Show:

- Booking code and customer-facing reservation status.
- Rental period, quantity, event date, fulfillment and redacted address summary as appropriate.
- Authoritative amounts: rental total, collected payments, remaining balance, deposit expected/received/used/returned.
- Payment status and instructions for pelunasan (verified booking context required).
- Per-booking activity/timeline and official support contact.

| Internal reservation status | Customer label |
|---|---|
| `AWAITING_PAYMENT` | Menunggu Pembayaran |
| `CONFIRMED` | Pesanan Dikonfirmasi |
| `PREPARING` | Sedang Disiapkan |
| `READY` | Siap Diserahkan |
| `ON_RENT` | Sedang Disewa |
| `RETURNED` | Barang Dikembalikan |
| `COMPLETED` | Selesai |
| `CANCELLED` | Dibatalkan |
| `EXPIRED` | Pembayaran Kedaluwarsa |

**Payment status is separate from reservation status.** `UNPAID`, `PARTIALLY_PAID`, `PAID`, and `OVERPAID` reflect net rental payments. A `CONFIRMED` booking can legitimately be partially paid after a verified DP. If money is accepted after inventory is no longer safe, show a **“Pembayaran diterima, pesanan perlu ditinjau admin”** warning; do not present it as a successful booking confirmation. `PAID_NEEDS_REVIEW` belongs to payment handling, not an invented reservation state.

---

## 5. Shared components and state behavior

### 5.1 Component library [Design proposal]

Representative components:

- `SiteHeader`, `MobileNavigation`, `Footer`, `PageSection`.
- `Button`, `TextField`, `DateRangePicker`, `QuantitySelector`, `FormFieldError`.
- `ProductGallery`, `ProductCard`, `AvailabilityForm`, `PriceBreakdown`.
- `BookingStatusTimeline`, `StatusChip`, `EmptyState`, `ErrorState`, `LoadingSkeleton`.
- `ConfirmDialog`, `AdminDataTable`, `AdminCalendar`, `InspectionPanel`, `DepositSummary`.

**Buttons:** primary dark brown with white text; secondary outline; ghost for tertiary actions; destructive requires confirmation; gold-accent action reserved for rare emphasis. Every async action needs loading, disabled, success and failure feedback.

**Inputs:** label above field, required indicator in text, helper/error below, readable currency formatting, normalized WhatsApp, and explicit validation. Client validation improves usability; backend validation remains authoritative.

**Dialogs:** brief confirmations only. Multi-step product editing, reservations, returns and deposit settlement should use a full page or a sufficiently roomy side panel.

**Notifications:** inline for form errors; toast for noncritical successful updates; persistent banner for operator attention (particularly payment valid but inventory unsafe).

### 5.2 State coverage checklist

Every dynamic screen should consider **initial, loading, empty, partial data, success, validation error, permission denied, inventory conflict, provider unavailable, unexpected error**.

| Situation | Required behavior |
|---|---|
| No stock on selected dates | Explicit 0 available; offer another period |
| Backend `409 INVENTORY_NOT_AVAILABLE` | Recheck availability, preserve safe inputs, no booking-success claim |
| Invalid period | Field-level explanation and focus/error association |
| Payment pending | Neutral verification status, never final-success animation |
| Hold expired | Show expiry + restart/recheck instructions |
| Late valid payment without safe allocation | Persistent review message and admin contact |
| Empty admin table | Clear empty state; useful next action only where authorized |
| Maintenance/damage | Visible reason to authorized admin, blocked availability |
| One of two units returned | Show unit-level partial return; not whole-booking return |

Do not communicate statuses by color alone; use text, shape/icon where helpful, and screen-reader announcements for asynchronous updates.

---

## 6. Admin dashboard specifications

### 6.1 Admin layout [Design proposal]

Desktop: persistent sidebar + top bar + content region. Tablet: collapsible sidebar. Mobile: sheet navigation with essential operational support; denser tables may become stacked cards. Breadcrumbs on detail/editor screens.

Navigation: Dashboard · Produk · Reservasi · Kalender · Inventaris · Pelanggan · Pembayaran · Pengiriman · Pengembalian · Pengeluaran · Laporan · Pengaturan.

Admin/Owner permissions must be enforced on the **backend**, not just by hiding actions.

### 6.2 Dashboard `/admin` [PRD]

The dashboard (#160) shows future reservations, overdue units, units on rent,
and verified net rental receipts for the current WIB month. Each links to its
source module. Provisional availability is shown with today's schedule.

Attention lists exceptional conditions separately by source. Today's schedule
distinguishes operational handoff, delivery time, and expected return.
Finance separates verified receipts and refunds from review funds and deposits.
Use a compact sans-serif layout with grouped desktop navigation and a
keyboard-accessible drawer on mobile. See [OPERATIONAL_QUERIES.md](development/OPERATIONAL_QUERIES.md#dashboard-layout-160) for metric bases.

### 6.3 Product management [PRD basics + design proposals]

The PRD requires owner-managed product copy and photos, package contents and pricing, deposit, and service area. Per #158, the product editor presents name, description, photos, and package management. Package contents provide the included items. The detailed workflows below come from the expanded design source and **must be reconciled with the initial single-product MVP**.

**Minimum MVP:** edit/publish the one actual product and its approved content, preserving reservation pricing snapshots.

**Extended editor proposal:** `/admin/products`, `/admin/products/new`, `/admin/products/[productId]` with tabs/sections:

1. Basic information: name, slug, short/full description, display order.
2. Images: multiple files, primary selection, ordering, alt text, replacement, delete when safe.
3. Package contents: confirmed items included in each package.
4. Rental pricing and refundable deposit.
5. Duration/booking rules and included items.
6. SEO metadata and social preview.
7. Physical unit relation.
8. Owner-only review, preview, publication.

**Product lifecycle proposal (not mandatory PRD statuses):**

| Proposed state | Public visibility | Admin action / restriction |
|---|---|---|
| `DRAFT` | Not public | Edit, authenticated preview; delete only if safe |
| `PUBLISHED` | Public | Edit, unpublish/archive with proper checks |
| `ARCHIVED` | Not bookable | Preserve existing reservations, snapshots, reporting, and unit history; restore to draft if allowed |

If these statuses are adopted, ensure changes are explicitly reflected in `DATABASE.md`, `API.md`, and GitHub Issues. **Do not assume they exist in the current model.** Restrict public API and indexing so drafts are not exposed. A draft preview requires authenticated access and `noindex`.

**Publication validation proposal:** name, unique slug, actual short description, approved price/deposit, valid duration rules, primary approved photo, and at least one active associated unit. Show all missing fields together. Product archival must never erase booking history or immutable pricing snapshots.

**Image management proposal:** JPEG/PNG/WebP, MIME and size checks on Express.js, optimized thumbnails/previews, safe storage access, alt text, and deletion safeguards. Exact upload limit, storage provider, and optimization pipeline are open technical choices.

### 6.4 Reservations `/admin/reservations` [PRD]

**Implemented #50:** [Admin reservation UI](development/ADMIN_RESERVATION_UI.md)
records list/detail/manual commands, recovery, session privacy and responsive
calendar/list behavior. Existing style tokens remain proposals as documented;
this implementation does not approve commercial policy or complete launch QA.

**List:** booking code, customer, product, period, unit(s), reservation status, payment status, total, actions. Filters for code/name/WhatsApp, date range, status, payment state, physical unit; product filter is optional while there is only one product. Mobile uses stacked records instead of an unreadable table.

**Detail hierarchy:** booking identity → rental/event summary → product/pricing snapshot → allocated units → paid/outstanding → fulfillment → deposit → unit returns/inspections/damage → activity log.

**Actions:** manual booking with same transactional allocation checks; payment record with amount/method/time/reference/actor; reschedule through safe backend command; cancellation with reason and policy. Owner override of confirmation without payment requires owner authorization, reason and audit trail. Show only actions valid for the current state.

### 6.5 Calendar `/admin/calendar` [PRD]

- Default monthly view, ideally one row/resource lane per physical unit.
- Show booking code, unit, rental period, status and maintenance blocks.
- Distinguish *active hold*, *confirmed booking*, and *maintenance* by label/pattern, not color alone.
- If buffer days are configured, make them visible; do not invent fixed buffer rules.
- Clicking an item opens a short summary with link to detail.
- Provide keyboard-accessible list/table alternative for critical functionality.

### 6.6 Physical inventory `/admin/inventory` [PRD]

Implemented #51 interaction/state boundaries are documented in [INVENTORY_UI.md](development/INVENTORY_UI.md). Unit photos are private physical-unit evidence, distinct from public product imagery. Condition-change history records deterioration; detailed inspections, damage charges and repair closure follow #54/#56.

Each card/row: unit code (`ROTARY-001`/`ROTARY-002`), linked product, actual image, condition, activation state, current rental, next booking, maintenance alert, history.

Admin actions: condition updates, maintenance scheduling, deactivation (with collision checks), usage and damage history. Adding more inventory units or moving units between products is a **future-compatible UI proposal**, not proof that multiple products are part of MVP.

Never show a global `AVAILABLE` badge as a date-specific booking guarantee. Availability depends on period, holds, reservations, maintenance, damage, activation, and return/inspection clearance.

### 6.7 Payments `/admin/payments` [PRD]

- List payment attempts with source (Midtrans/manual), order/reference ID, amount, payment status, reservation, timestamps.
- Show verified amount received, remaining rental balance, refund history, and unresolved provider mismatches.
- Provide a dedicated admin-review flow for valid payments tied to expired or unsafe allocations; **do not** auto-confirm or reassign inventory.
- Clearly distinguish `PENDING`, verified `PAID`, failed/expired/cancelled, and payment attempts in review.
- Manual payment capture must collect method, amount, reference/evidence, time, and actor. Administrative adjustments require permission and audit.

### 6.8 Deliveries and handovers `/admin/deliveries` [PRD]

Show scheduled pickup/delivery, responsible operator where recorded, customer, unit, planned time, actual handover time, receiving party and required private handover evidence. Show the last day of use separately from the actual return and any approved return appointment.

Represent `PREPARING`, `READY`, and `ON_RENT` through backend-controlled operations. Do not enable physical handover when required deposit/payment or inventory condition checks are unmet under approved policy.

The [fulfillment workspace](development/FULFILLMENT_UI.md) filters schedules by WIB date and shows planned and actual times separately. The operator reviews the complete batch before submitting handover and confirms actual deposit receipt separately.

### 6.9 Returns, inspection and damage `/admin/returns` [PRD]

**One inspection workflow per physical unit** for every reservation quantity:

- Actual return date/time and receiver.
- Condition: `GOOD`, `MINOR_DAMAGE`, `DAMAGED`.
- Photo/evidence, notes, damage estimate/final amount, repair/maintenance need.
- Cleared-for-next-handover state only when inspection is complete and unit condition allows it.

Whole reservation must not become `RETURNED` while another allocated unit is still out or pending return. Show partial return explicitly.

The [returns workspace](development/RETURNS_UI.md) displays receipt, inspection, damage review and repair separately for each assigned unit.

### 6.10 Deposit management [PRD]

Clearly separate **refundable deposit / jaminan** from rental payments. At handover, show expected versus **actually manually collected** deposit. Required admin fields: collected amount, method, time, proof/reference, actor.

At settlement, review:

- Deposit collected.
- Actual damage deduction.
- Amount refunded.
- Additional damage receivable above deposit, if any.

Deduction + refund must not exceed the collected amount. Manual deposit movements require traceable evidence and responsible actor. Held deposits are liabilities, **not rental income or operational surplus**.

### 6.11 Customers, expenses, reporting, settings [PRD]

**Customers:** name, normalized WhatsApp, optional email, booking history and rental count with role-limited access; no customer account registration in MVP.

**Expenses:** date, category (maintenance, repair, cleaning, transport, decoration, marketing, other), positive integer rupiah amount, note, actor.

**Reports:** collected rental payments net of verified refunds, damage receipts, operating expenses, outstanding balance, held deposit obligations, and **“surplus kas operasional”** rather than audited profit.

**Settings:** owner-approved prices, deposit rules, delivery regions/fees, rental duration/buffer, operational windows, cancellation policy, business contact, and role-scoped admin settings. Incomplete go-live settings must be flagged and production payment disabled until required commercial configuration is approved.

---

## 7. Responsive, accessibility, content and performance

### 7.1 Responsive behavior [PRD mobile-first + Design proposal]

Test at approximate widths **375, 390, 430, 768, 1024 and 1440 px**. Actual breakpoints should respond to available content space, not device names.

- No horizontal scrolling on customer pages.
- Stack forms below tablet widths; keep order summary before payment confirmation.
- Admin tables may collapse to cards or scroll when comparison genuinely requires it.
- Keep hero product photo centered on real merchandise.
- Respect device safe-area insets; sticky actions must never obscure input controls or error messages.
- Test mobile Midtrans redirect/return handling, including state after network interruption.
- Product-image admin controls must stay usable without mouse-only drag-and-drop.

### 7.2 Accessibility [PRD + Design proposal]

Target WCAG 2.2 AA where practical: sufficient contrast; semantic headings; properly associated form labels and error descriptions; visible focus; complete keyboard navigation; focus trapping/restoration for dialogs; live-region announcements for availability and payment state; meaningful alt text; no color-only status; reduced-motion support. Drag sorting needs keyboard-operable alternative.

Implementation #22: [UI_PRIMITIVES.md](development/UI_PRIMITIVES.md) records shared controls/dialogs/feedback, contrast adjustments, system-font hosting/rights and scoped browser checks. Exact styling remains proposed for design review; this record does not approve brand assets or change business requirements.

### 7.3 Search and privacy

- Customer pages may use appropriate SEO metadata and Open Graph assets after brand assets are approved.
- Booking detail and customer-specific pages should not be indexable or treated as public discovery pages.
- Draft previews (if implemented) must be protected and `noindex`.
- Only show approved products, claims, prices and policies in public UI.
- Do not embed private payment or customer data in public page metadata or cached responses.

### 7.4 Reliability and UI trust

- Present meaningful errors on API/network failure; do not replace failures with success or fake empty lists.
- Preserve user input where safe when backend returns validation/conflict errors.
- Never display payment confirmed solely from browser callbacks.
- Avoid caching personalized booking/payment responses across users.
- Distinguish skeleton/loading from a data source that is genuinely empty.

---

## 8. Frontend/backend responsibilities and architecture alignment

**Target directories (not `apps/web` or `apps/api`):**

```text
lumora/
├── fe/                           # Next.js, TypeScript
│   └── src/
│       ├── app/                   # Customer and /admin routes
│       ├── components/            # Shared primitives and visual widgets
│       ├── features/              # Catalog, availability, checkout, payments, operations
│       └── lib/api/               # Typed Express API clients
├── be/                           # Express.js, TypeScript
│   └── src/
│       ├── modules/              # auth, catalog, inventory, availability, reservations,
│       │                        # payments, operations, finance, reporting
│       ├── middleware/
│       ├── shared/
│       └── app.ts
├── docs/
│   ├── PRD.md
│   ├── DESIGN.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE.md
│   └── API.md
├── AGENTS.md
└── README.md
```

This is a **recommended target layout**, not proof that these code directories already exist. Keep the exact configuration and folder layout aligned with `ARCHITECTURE.md` and actual implementation decisions.

| Frontend `fe/` | Backend `be/` |
|---|---|
| Responsive UI, forms, field-level feedback | Authoritative request validation |
| Server-provided product information | Approved product publication/content rules |
| Show server-provided prices and inventory availability | Price, snapshots, overlap and atomic unit allocation |
| Receive safe Snap token/redirect | Midtrans server key, transaction creation and webhook verification |
| Render statuses and timelines | Reservation/payment/deposit transitions, audit and permissions |
| Page metadata and public presentation | Security, customer lookups, reporting and financial aggregation |

**Same public origin:** reverse proxy sends `/api/*` to Express.js and website traffic to Next.js. **All business APIs belong to Express**, not Next.js Route Handlers or Server Actions. See [`API.md`](API.md) for endpoint contracts.

**Important payment/booking invariants reflected in UI:**

1. `GET /api/availability` is informational; only a successful transactional hold means assigned inventory.
2. Both checkout and admin booking use the same conflict/locking rules; multi-unit allocation must be all-or-nothing.
3. Payment and reservation statuses are separate; verified DP may produce a confirmed, partially paid booking.
4. Duplicate webhooks/payment callbacks must not duplicate collected amount or confirmation.
5. Late payments after unsafe expiry are admin-review cases, not new automatic holds.
6. Physical unit stays blocked for a new handover until return and inspection are complete under approved operational rules.
7. Deposit collection/refund is recorded manually and remains separate from rental revenue.

---

## 9. Acceptance checklist and traceability

### 9.1 UI/UX acceptance checklist

- [ ] **Brand:** Lumora naming, logo choice, colors and typography are consistent; provisional copy/branding clearly marked until approved.
- [ ] **Homepage:** responsive hero, legitimate product imagery, availability CTA, process overview, contact/FAQ.
- [ ] **Product:** actual specs/images/fees/terms only; rental price and refundable deposit separately visible.
- [ ] **Availability:** handles valid/invalid dates, invalid quantity and quantities above available stock, sold out, stale results and `409` inventory conflicts.
- [ ] **Checkout:** delivery/pickup fields, DP/full, server-calculated price, terms acceptance, progress, 30-minute hold, retry/expiry.
- [ ] **Payment:** distinguishes pending, verified paid, failed, expired, and paid-needs-review; never treats frontend callbacks as final truth.
- [ ] **Booking:** code + WhatsApp protected lookup, correct status/timeline, remaining payment and deposit breakdown.
- [ ] **Admin:** reservations, per-unit calendar, inventory, payments, handover, unit-level returns, damage, deposits, expenses and operational cash reporting.
- [ ] **Lifecycle:** only valid backend-supported actions appear; approval/audit remains backend-enforced.
- [ ] **Visual states:** initial, loading, empty, validation, conflict, unavailable provider, access denied, unexpected failure, recovery.
- [ ] **Responsive:** representative mobile/tablet/desktop layouts verified without hidden controls.
- [ ] **Accessibility:** keyboard, focus, contrast, form errors, alt text, live regions and reduced motion reviewed.
- [ ] **Security:** no private booking data leak through route, metadata, public API or shared cache.
- [ ] **MVP boundaries:** proposals for catalog expansion and complex product lifecycle do not displace mandatory PRD delivery.

### 9.2 PRD traceability

| Area in this DESIGN.md | Main PRD requirements |
|---|---|
| Customer homepage / catalog / product detail | §§4, 6, FR-02, FR-05 |
| Availability and dates | §5 BR-01–BR-08, §6 FR-01, §10 AC-01–AC-04 |
| Guest checkout and price display | §§4–6, 8, 10; BR-09–BR-11, FR-03, PAY-01, AC-07–AC-08 |
| Public booking lookup and status | §§4, 6, 10; FR-04, FR-06, AC-05, AC-10 |
| Payment states and admin reconciliation | §8 PAY-01–PAY-06, §10 AC-05–AC-08 |
| Admin booking, calendar, inventory | §7 FR-07–FR-08, §10 AC-01–AC-04 |
| Returns, damage and deposit | §7 FR-09–FR-10, §8 DEP-01–DEP-03, §10 AC-09 |
| Customers, expenses, financial reporting | §7 FR-11–FR-12 |
| Security, privacy, accessibility, operational readiness | §§9–10, AC-10 |

---

## 10. Decisions required before final design / go-live

The design should accommodate configurable and as-yet-unapproved information without misleading production visitors.

| Decision | Current handling |
|---|---|
| Final Lumora logo / tagline / font licensing | **[Needs approval]** Use proposed designs only for internal review |
| Authentic photos and measurable product specifications | **[Needs approval]** Hide unknown factual attributes; never infer from reference image |
| Rental price and pricing period | **[Needs approval]** PRD's Rp850,000 example is not approved |
| Security deposit amount and manual timing | **[Needs approval]** PRD's Rp200,000 example is not approved |
| Delivery fee, service area and fulfillment method details | **[Needs approval]** Do not fabricate supported cities or fees |
| Rental minimum/maximum, handover hour, buffer and lateness rules | **[Needs approval]** Keep configurable and expose clear policy |
| Down payment final %, balance deadline, enabled Midtrans methods | **[Needs approval]** PRD proposes default 50% and 30-min hold; verify method alignment |
| Cancellation, refunds and nonrefundable DP conditions | **[Needs approval]** Display approved terms version at checkout |
| Damage assessment and deposit refund process | **[Needs approval]** Ensure real operator policy is published |
| Official WhatsApp, business email, social handles and domain | **[Needs approval]** Do not publish sample contact details |
| Product publication states and generic catalog management | **[Design proposal]** Approve scope and synchronize DB/API contracts |
| File upload provider and image size limits | **[Technical decision]** Define via foundation GitHub Issues |
| Whether additional dedicated content pages are needed | **[Design proposal]** Homepage sections suffice for MVP if appropriate |

**Production payment acceptance must remain disabled** until mandatory owner-approved commercial policies and real provider credentials are configured, as required by the PRD.

---

## 11. Implementation handoff instructions

Issue #87 has a [visual audit and desktop/mobile proposal](development/proposals/0087/README.md), with an offline preview and fixture screenshots. Following Owner references, the clean-UI requirement, date/pool decisions and “buat sekalian lanjut”, implementation proceeds within those boundaries; [UI_POLISH.md](development/UI_POLISH.md) records actual changes and review evidence. Final visual review remains required before merge/closure. Neither the prototype nor implementation approves commercial assets, pricing, package contents or launch by itself.

Owner-requested Tailwind migration (5 November 2026, preparatory slice of #87): existing customer/admin styling now uses Tailwind utilities and shared theme tokens. See [STYLING.md](development/STYLING.md) for configuration, authoring and verification. This preserves the current palette, fonts and layout; it does not constitute approval of a new visual direction. The broader desktop/mobile proposal and final visual review remain in #87.

For every frontend GitHub Issue, link the relevant section of this document, PRD FR/BR/AC IDs, and the corresponding [`API.md`](API.md) contract. Specify responsive behavior, loading/empty/error/conflict states, accessibility acceptance, and backend dependencies. For proposed product lifecycle states or extra pages, first create a decision/tracking issue; do not silently treat them as PRD-approved MVP features.

**This document is a design specification, not a working application.** Implementations must be verified against the actual repository and approved owner parameters.

### Package catalog and booking (#166)

The product page displays package cards with descriptions and approved prices.
The **Pilih paket** link opens `/pemesanan` with that package selected. Booking
contains the date and stock check before checkout. The Owner product editor
opens on packages, with separate controls for product content and photos.
New package forms contain a name, description, and a single daily rate per unit.

### Package and website image editing (#168)

**Paket Sewa** manages descriptions, daily prices and package photos. Select a
cover independently of drag order. Reorder can also be done with buttons.
**Konten Website** manages one hero image, optional hero copy and the ordered
gallery. Reusing a package photo selects the existing asset. Hiding or removing
a gallery entry does not change its package cover or delete its file.
