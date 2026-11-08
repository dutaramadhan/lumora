# Private customer booking status (#36)

Follow-up #45 adds [current rental finances and payment handoff](CUSTOMER_PAYMENTS.md)
through a separate scoped rental projection. The unavailable financial/payment
boundary below records the original #36 scope; operational history and deposit
movements remain unavailable. Existing privacy and paired access rules still apply.

`/booking` and `/booking/[code]` provide paired code/WhatsApp verification and
consume the Express #33 scoped lookup/read/logout contract. The receipt links to
the code route, and the customer footer links to the empty lookup form. A code
in a URL only prefills the form; it causes no automatic lookup or data access.
Phone numbers and CSRF values never enter URLs. No Next business API, database
migration, inventory writer or payment integration is introduced.

The native form method is POST so a non-hydrated submission cannot put WhatsApp
in a query string. JavaScript performs verification against Express; the page
does not implement a fallback business POST handler.

## Verified display and current backend limits

The page displays the current **reservation** status, quantity and usage dates.
It converts the exclusive API end to the last included local calendar day using
UTC calendar arithmetic: `[2026-11-05,2026-11-06)` shows one day on 5 November;
`[2026-11-05,2026-11-09)` shows four days through 8 November. No physical return,
buffer or handoff time is inferred. Recorded hold timestamps are formatted in
WIB; passing that deadline never changes reservation/payment status in the UI.

The stage guide highlights only the current server status. It does not assert
that earlier stages occurred, fabricate timestamps or mark later stages complete.
Cancelled/expired reservations display their actual terminal state separately.
The UI explicitly says activity history is unavailable: #33 exposes no event
timeline, and later operational queries own that integration.

The initial agreement's rental total, DP and expected manual deposit are exact
integer-rupiah strings, formatted with BigInt. They are historical agreements,
not current net receipts, outstanding amounts or deposit movements. Current #33
returns `financials.available:false` and null amounts; these render **Belum
tersedia**, never zero. Reservation confirmation does not imply full payment.
Payment status, review state and settlement instructions remain unavailable
until the owning payment work (#38/#40/#42/#45) supplies a reviewed contract.
`PAID_NEEDS_REVIEW` is not accepted as a reservation status. No provider callback,
URL parameter or browser flag can make the page show a paid booking. Package
snapshots remain #91; no example package or current catalog price is substituted.

## Privacy and session lifecycle

The page uses dynamic rendering plus private no-store headers, noindex/nofollow
metadata/header, and no-referrer policy. Server-rendered HTML contains no booking
records; only an explicit successful paired lookup reveals a decoded projection.
API calls use same-origin credentials, no-store, bounded timeouts and refuse
redirects. The browser cannot access the HttpOnly cookie. Response decoding
requires the requested code and, for refresh, exact reservation ID; unknown fields,
internal notes, customer contacts and provider details are never projected.

Booking details/CSRF stay in memory only. There is no local/session storage,
service-worker cache or automatic page-load session recovery. Editing/opening
another code route does not authorize it. Refresh uses scoped GET, not repeated
lookup, and does not extend the absolute 15-minute session. Expiry clears local
data and requires paired verification again. Backend expiry/revocation remains
authoritative; the local clock only hides data conservatively.

Visibility changes and pagehide synchronously apply a CSS privacy shield, cancel
pending reads, advance request sequence and remove the displayed projection.
Only minimal scope metadata remains for revalidation. Focus/pageshow/returning to
the tab checks the scoped session before revealing data again. Failed refresh,
including network/malformed/cross-booking responses, keeps the old data hidden;
401/403/404 require fresh lookup. Late responses cannot restore an invalidated
view. Lookup/close-access broadcasts carry only an invalidation signal, clearing
other same-origin tabs without sharing booking data or CSRF tokens.

Wrong pairs produce the same generic failure. HTTP 429 uses a bounded server
Retry-After (fallback 900 seconds), disables lookup during the countdown and never
automatically retries. Origin/CSRF/internal errors do not display backend text.
The UI follows the existing #33 socket-source and code quotas, without adding a
client-side authorization substitute.

Close-access immediately hides details and posts logout with CSRF. Server 401
means access is already over. Other failures keep the projection hidden and offer
explicit logout retry; the UI never claims an unconfirmed revocation succeeded.
The pending CSRF context is retained only in memory until completion/expiry.

## Presentation and verification

The responsive cream/brown layout uses utilities directly in TSX, shared controls
and small focused display helpers. Native required labels, keyboard form submit,
44px targets and polite live feedback cover lookup/loading/failure/recovery.
Private details use a dedicated shield independent of Admin state. There are no
invented official contact details or financial policies; #12 still owns approval.

Four unit cases exercise scope/date/money decoding, rejected payment-as-reservation
and future financial contracts, exact safe transport/CSRF, and generic/throttled
errors. The production browser journey covers code-only denial, wrong pairs,
throttling, current statuses, unavailable finances, expired hold versus reservation
state, failed/cross-booking refresh, visibility revalidation, late-response denial,
cross-tab invalidation, failed logout/retry, session expiry, no private storage,
headers/noindex and 320–1440px overflow. Backend #33 tests remain the real cookie,
database quota, CSRF and cross-booking authority proof; browser fixtures do not
replace them. Run `npm run check` and `npm run smoke --workspace fe`.
`BOOKING_SCREENSHOT` optionally supplies a synthetic desktop/mobile filename prefix.
