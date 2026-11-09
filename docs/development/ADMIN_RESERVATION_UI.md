# Admin reservations and unit calendar UI (#50)

The frontend now consumes [reservation commands #48](ADMIN_RESERVATIONS.md) and
[operational reads #49](OPERATIONAL_QUERIES.md). Next.js renders presentation only;
Express owns authorization, current price, units, hold expiry and financial truth.
The dashboard and physical inventory/fulfillment/return/deposit screens remain
their own issues. This slice adds no endpoint, schema, business rate or policy.

## Screens

- `/admin/reservations`: code/name search, independent reservation/payment filters,
  optional normalized WhatsApp, inclusive usage range and physical-unit filter.
  Backend cursor pagination replaces the current page; errors clear stale results
  and never appear as an empty list. Each card shows booking code, customer name,
  period, unit codes, exact total/net/outstanding and separate review funds.
- `/admin/reservations/:uuid`: current contact/event/fulfillment and units, original
  pricing/terms snapshot, actual independent rental ledger, expected deposit and
  paginated timeline. Original quote dates remain distinct from rescheduled dates.
  Contact comes from the agreement, not a subsequently edited customer profile.
  Actual deposit balances are omitted from these screens; the dedicated
  [#55 ledger](DEPOSITS.md) owns actuals and #56 will consume it. Expected deposit is not
  represented as collected money. Payment/refund entry links to the existing
  payment workspace; no duplicate financial writer is added.
- `/admin/calendar`: Jakarta month and optional physical-unit filter, per-unit
  date lanes and an always-accessible list alternative. Active recorded holds,
  confirmed bookings and maintenance differ by text and border treatment, not
  color alone. Click/keyboard activation opens a summary and scoped detail link.
  Focus moves to the summary and returns to its opener when closed. The scrollable
  chart stays inside its container on small screens; list mode avoids horizontal
  navigation. Pagination explicitly warns when other schedule pages exist.

Empty calendar space/global GOOD condition never promises availability or safe
handoff. Unresolved return/inspection history remains visible even outside a unit's
displayed month. Cancelled/released allocation visibility follows the backend's
calendar contract. No unapproved preparation/buffer days are invented.

## Manual entry and commands

Manual entry loads current published product/terms and requests an authoritative
quote before consent and confirmation. It collects required name/WhatsApp/event,
quantity, fulfillment, payment choice and operator reason; email/notes are optional.
Delivery requires configured region, address and an offset-aware preferred time.
The datetime-local field is explicitly WIB, converted to UTC independently of
the browser's timezone. Reloading terms preserves personal form values in memory,
but clears quote/consent. Changing price-relevant choices aborts stale quote work,
clears consent and requires another backend quote.

All date forms use inclusive **last day used**. Same start/last supports one day;
5–8 November becomes `[5,9)` at the API boundary. This is input normalization,
not browser duration/pricing authority. No client total, stock ID or money receipt
is sent to manual creation. A successful manual command creates a 30-minute hold;
it is not a paid/confirmed booking or a Snap payment attempt.

Reschedule/cancel appear only in applicable pre-handoff states. Owner unpaid
approval is absent for Admin and requires an explicit Owner checkbox, reason and
policy reference. All existing-agreement commands carry the viewed immutable
version; no silent version upgrade or physical-history override occurs.
Backend eligibility/deadline/permission checks remain final authority.

Every command requires a review dialog before first POST. Escape dismisses review
without sending. A known first validation/conflict rejection preserves editable
inputs; a stale reservation version closes that command and reloads detail for a
new explicit decision. Network failure, unknown response or malformed successful
receipt freezes body and idempotency key. Only explicit same-body/same-key retry
is available, with no automatic POST retry. A later rejection cannot erase an
earlier uncertain result. Internal same-tab links and unload are guarded during
an unresolved command; explicit discard warns to inspect current data first.
Browser back/history or closing the tab can still discard in-memory context, so
operators must inspect current records before a new command after navigation.

Validated command receipts prove a command was recorded, not current booking
state. The UI fetches current detail/list after success. Unpaid approval never
increments money and cancellation never marks refunds complete. Refunds/review
remain in the payment workspace.

**OPEN DECISION #12:** production scheduling/reschedule policy remains gated by
the backend. A rejected policy/configuration is shown as a recoverable error,
never a fake success or a frontend bypass. Synthetic same-duration reschedule
works only in explicit development/test fixtures already authorized by #48.
Event dates/delivery appointments do not silently move with rental date edits.

## Privacy, decoding and style

Only generic page metadata/markup and a validated route UUID are server-rendered;
no private booking data enters HTML or React Server Component payloads. The
authenticated client loads records after session verification. Existing global
Admin visibility shielding, role/user generation remounting and scoped request
abort guards remain intact. Detail state is also keyed by route UUID. Role changes
discard old forms/receipts and remove Owner-only actions, including open dialogs.
No private drafts, response bodies or retry context are stored in local/session
storage. These forms use memory only; permissions are still enforced by Express.

Typed API projections validate IDs, periods, enums, exact integer money, complete
distinct assignment sets, immutable agreement identity, unavailable deposit
metadata and command receipt scope. Calendar responses must match requested
month/unit. Display-only totals use BigInt formatting, never Number rounding.
Timeline renders selected evidence fields as escaped text, not raw JSON/HTML.
Operational query filters containing names/phones must retain the deployment's private
logging/redaction controls; this UI introduces no analytics/response logging.

Tailwind utilities are primarily inline JSX, with existing controls/status/native
dialogs. Small status labels and shared date formatting stay near their reusable
display components. There are no companion `styles.ts` maps or a new styling
framework. Styling preserves the existing warm neutrals, serif headings and compact
responsive cards. With Preflight omitted, edge borders use edge-specific styles
to avoid accidental medium-width borders on other edges.

## Verification

```powershell
npm run check
# PostgreSQL TEST_DATABASE_ADMIN_URL must point to the disposable-test cluster:
npm run test:contracts --workspace fe
# Stop this checkout's next dev first; install/select a Playwright browser:
npm run smoke --workspace fe
```

Five client tests cover exact money, independent state, scope/invalid DTO denial,
command transport/replay and restricted dynamic navigation. Three additional
contract tests execute the UI client against actual Express HTTP and disposable
PostgreSQL, including atomic quantity-two holds, Owner denial/approval, immutable
receipt replay versus current state, reschedule/conflict and paid cancellation
without refund. They run in the PostgreSQL CI job with no real provider credentials.

The production browser journey covers empty/error/filter/pagination, single-day
quantity-two delivery entry and WIB conversion in a New York browser, quote/consent,
lost-response same-key retry, current detail, stale version/inventory conflict,
Owner approval without cash, cancel/Escape, calendar unit/list pagination,
role downgrade during an open dialog and zero browser storage. Desktop/mobile
overflow is checked at 375/390/430/768/1024/1440 px. Optional ignored screenshots
use `ADMIN_RESERVATIONS_SCREENSHOT`; inspect list/detail/calendar/manual layouts
as well as automated assertions. Screenshot fixtures are synthetic, not approved
business data. Owner visual review and whole-MVP accessibility/release checks
remain separate; green tests do not imply production policy approval.
