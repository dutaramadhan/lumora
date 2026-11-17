# Customer landing, product and legal pages (#27)

Follow-up #87 applies the reviewed warm/clean direction: stronger responsive hero, honest curved empty-photo placeholder, availability teaser, information cards, four readable rental steps, structured footer and a bounded legal reading panel. Existing product names, approved photos/specifications, policy versions and precision-safe monetary values still come from the same client/API. No price or contact is invented. See [UI_POLISH.md](UI_POLISH.md).

The former disabled date/quantity teaser is replaced by #34's shared [customer availability form](CUSTOMER_AVAILABILITY.md), using #30 for advisory checks. It supports one-day/inclusive-range selection, invalidates stale results and never holds stock or enables checkout. Missing #12 scheduling approval remains an honest unavailable state. Packages remain #91/#92 plus the mapped booking issues.

Routes `/`, `/products/standing-rotary-premium`, `/terms` and `/privacy` now provide Indonesian customer presentation. Existing serif/system fonts and ivory/brown/gold tokens are reused; no stock/reference/generated inventory images, fabricated testimonials, physical specifications, example prices or contact details are shipped.

## Editorial homepage (#156)

The homepage has its own layout and scoped cream, brown and gold tokens. Cormorant Garamond and DM Sans are served locally under OFL. Navigation, availability and catalog loading reuse the existing customer components. Published catalog photos appear in the hero and gallery. An abstract stationery composition fills the hero when there is no published photo. Unpublished rates, deposits and contact details stay absent.

The landing page routes customers from the hero directly to advisory availability. The selected date or inclusive range and quantity still follow the existing checkout handoff. Sticky navigation, responsive booking controls, a numbered process and native FAQ disclosures support keyboard use. Smooth scrolling and disclosure motion respect reduced-motion settings. Product detail, legal pages, SEO metadata and the launch indexing gate retain their existing layouts and behavior.

## Product booking panel (#158)

The product URL and its `#pemesanan` deep link share one page. On desktop the booking panel sits alongside the product details. On mobile it follows the introduction. The header links directly to that panel. Published packages show their contents and exact-duration rates. The booking panel carries a chosen package and revision to checkout only when the package covers that duration. Deposit and delivery fees appear separately when published. Approved product photos appear when published, and policy text remains on the terms page. The product editor and public pages omit standalone specifications. Package contents explain the included items. Existing catalog revisions and API fields remain compatible.

The booking panel uses the existing availability request and checkout handoff. A positive result passes the selected usage dates, quantity, and package preference into checkout. Checkout rechecks the package and revision against the current catalog before fetching a quote. An insufficient result retains the selection so customers can adjust it. These checks follow the configured scheduling policy and do not hold inventory.

## Published source and transport

The typed browser client reads only `GET /api/products/standing-rotary-premium` through the public same-origin Express boundary. Requests omit cookies, disable caching/redirects, support cancellation and have a 15-second deadline. HTTP failures expose status only; unexpected/malformed JSON produces a generic recoverable UI error rather than rendering raw payloads.

DTO projection keeps public name/description/specifications, approved media, and approved production commercial/terms data. Draft/actor/other internal fields are ignored. Photos must be same-origin `/api/media/<uuid>` previews with meaningful alt and bounded dimensions; arbitrary/external/private/data URLs are rejected. Images bypass Next optimization to preserve the backend's current-publication/no-store checks, rather than creating an independent cached public copy. Failed images show a retry action. Money remains canonical decimal strings; BigInt is used only for exact Indonesian currency **display**, never quote/DP/availability/payment calculation.

Commercial information is hidden unless the API explicitly marks it ready, with matching rental/deposit/terms version UUIDs. Content-only/unconfigured older responses remain safe; unknown prices, deposits and images use explicit empty states. Legal pages render only the approved production terms returned by Express, as escaped plain text. Missing/unpublished documents show unavailable states; there is no invented legal boilerplate.

## Experience and accessibility

Homepage has the actual published introduction/photo when available, product/detail links, conceptual rental process, gallery, policy FAQ, booking status and contact/footer sections. The process explains the PRD's default customer journey without claiming dates, fees, handoff shortcuts or operational permissions. Product detail pairs the availability panel with the published product introduction, gallery, exact-duration rates, separate deposit and delivery fees. No rental total is computed in the browser.

Navigation includes Beranda, Produk, Cara Sewa, Galeri, FAQ and Kontak. Mobile uses the existing modal for managed focus, keyboard trap, Escape/close and focus restoration; same-page anchor selection focuses its destination. Galleries have labeled thumbnail/previous/next buttons, arrow/Home/End navigation, selection announcement and a modal with meaningful alt and close/focus behavior; no automatic carousel motion. Native details/summary provides keyboard FAQ disclosure. Responsive layout is tested at 375/390/430/768/1024/1440 pixels. Static titles/descriptions/Open Graph identify page purpose without private/unpublished facts; indexing remains disabled pending launch approval. No canonical production hostname or unapproved social image is invented.

## Booking, contact and launch gates

“Pesan Sekarang” on the product page opens its availability panel. After a positive advisory result, “Lengkapi detail pesanan” opens checkout with the selected dates and quantity. Production availability still requires #12 approval. This page does not infer availability from catalog/unit flags or expose a payment action. Prices are not a promise of inventory; payment truth and inventory locks remain in Express.

The current public API has no approved contact/WhatsApp field. Contact sections therefore explicitly show that official contact is not yet available; no guessed `wa.me`, phone, email, address or contact form is added. Owner decision #12 plus an approved publication contract must supply real contact before go-live. Required legal links exist, but their approved terms/privacy content and all operational/launch sign-off still need completion before public release (#68). These are explicit remaining gates, not claims of launch readiness.

## Verification and deployment

`npm run check` adds typed-client tests for public credential/cache/timeout behavior, safe DTO/media projection, commercial approval gating, aligned version IDs and exact large-money display. `npm run smoke --workspace fe` adds production Playwright journeys for loading/404/error/retry, approved product/fees/specs/legal, unknown fields, image failure/recovery, mobile navigation/focus, keyboard gallery/modal, disabled booking and six responsive widths. Existing admin/Owner/accessibility journeys still run. Static product/legal routes and generic noindex metadata require no backend during build.

Browser responses/photos are synthetic fixtures, not actual inventory or a live PostgreSQL end-to-end claim. Backend public visibility, approvals, snapshots and upload/finance/security invariants remain in the separate real DB suites. Optional local screenshots use `PUBLIC_CATALOG_SCREENSHOT` and are ignored artifacts. No backend/schema/dependency change is introduced. Deploy against the existing same-origin #23/#24/#25 Express APIs; without that proxy/development rewrite the UI safely shows unavailable data. Root noindex must be reviewed explicitly at launch, together with approved content/contact/policy readiness.
