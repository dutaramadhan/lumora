# Guest checkout UI (#35)

Follow-up #45 adds [Snap handoff](CUSTOMER_PAYMENTS.md): READY sessions are
validated before a native new-tab redirect, with server-time countdown and
protected status recovery. The NOT_INTEGRATED-only boundary described below is
the historical #35 slice; production scheduling remains gated by #12.

`/checkout` implements the customer/event/fulfillment/consent form from PRD FR-03,
BR-09/10 and DESIGN §4.6. It consumes Express catalog, quote and checkout APIs;
Next.js adds no business endpoint, price authority or payment verification.
Tailwind utilities live directly in JSX with the existing shared controls.
The clean cream/brown layout has numbered form sections, a desktop summary
alongside the form, and one-column mobile controls with visible feedback.

## Selection, quote and terms

The availability form offers a checkout link only for a currently fulfillable
advisory result. Its URL carries only date mode/start/last/quantity preferences,
validated again on entry. No customer data, quote, price, hold or availability
authority is transferred. Opening `/checkout` directly supports a fresh selection.

Satu hari on 5 November becomes `[2026-11-05,2026-11-06)`; 5–8 November becomes
`[2026-11-05,2026-11-09)` and four days. The last usage day is included; physical
handoff hours, return timing, buffers and tariff rules are not inferred. The
existing shared calendar helper supplies display/transport normalization only.

The form loads published product terms/service regions and the public package
catalog. A customer chooses a package and can inspect its bundle and
exact-duration rates before requesting
`POST /api/products/standing-rotary-premium/packages/:id/quote` pinned to
`revision_id`. Empty/unavailable catalogs and durations with no matching rate
prevent submitting. Only the server's canonical
integer-rupiah strings supply rental subtotal, delivery fee, rental total,
due-now payment, estimated remainder and separate expected manual deposit.
BigInt-backed formatting preserves values above JavaScript's safe integer range.
No client tariff multiplication or DP rounding is added. DP/full selection follows
the approved server quote; the browser does not hardcode a percentage.

Changing the package/revision, dates, mode, quantity, fulfillment, region or DP/full invalidates quote
and consent, aborts pending quote work and prevents stale responses restoring it.
Hiding the page also invalidates an unsubmitted quote. No quote is held in browser
storage. Echoed request fields and matching configuration/terms versions are
validated before displaying a quote. Terms must match the published catalog
version. The customer can reload terms without losing entered guest data;
fresh quote and explicit consent are then required.

Full name, WhatsApp, event date and consent are required. Email and event notes
remain optional. Pickup sends only `{type:PICKUP}`. Delivery additionally requires
an explicit published region, bounded address and preferred date/time. The time
control is explicitly **WIB** and sends `+07:00`, independent of browser timezone.
Express revalidates pickup policy, phone syntax, addresses, dates and timestamps;
the UI does not approve an unavailable fulfillment method or event/rental rule.
Package names, contents and rates come from published Owner data. Packages
share standing stock. The creation receipt and authenticated booking display
the frozen package from the reservation; historical v1 bookings still render.

## Sending, retries and receipt

A submission snapshots the complete request and a CSPRNG UUID idempotency key
before transport. While sending, inputs/submit are disabled; a ref guard also
prevents duplicate handlers. There is no automatic POST retry. Network errors,
timeouts, malformed success bodies and unknown failures retain the exact payload
and key in memory, lock editing and offer **Coba ulang permintaan yang sama**.
Retry can retrieve the original creation receipt without creating a new booking.

Only documented backend failures that guarantee no creation clear the attempt:
known validation errors, inventory conflict, package/terms-version conflict, and known
checkout/business-configuration gates on an attempt with no earlier uncertain
outcome. After a lost response, even a later known gate cannot disprove prior
creation; editing stays locked and the original key is retained until a valid
replay receipt resolves it. Inputs remain, quote/consent are cleared for a
definitive first-attempt failure,
and the customer can explicitly adjust/recheck. On an unavailable or changed
package the catalog reloads and the customer explicitly selects again.
Raw API messages are never shown.
Unknown errors, including idempotency conflicts, never silently generate a key.

Private form values, payload and key are not stored in localStorage/sessionStorage,
URLs or logs. An unfinished attempt requests a native before-unload warning.
This protects explicit retries within the mounted page, **not recovery after
closing/reloading it**. No automatic resubmission occurs on reload; users with an
uncertain result should resolve the existing booking before starting another.

The implemented #32 receipt is explicitly a **creation event**, not current
reservation/payment truth. The UI displays the returned code, original deadline
in WIB and original amounts. A passed deadline explains that the receipt cannot
prove current status or release inventory. The UI does not allocate/release stock,
renew holds, infer paid/confirmed status, navigate to arbitrary provider URLs or
simulate payment success. Expected deposit and estimated post-payment remainder
are not a collected deposit or verified outstanding balance.

## Gates and verification

Public Express checkout still returns `503 CHECKOUT_NOT_READY` until #39 and
approved scheduling integration are ready. Unpublished/unconfigured catalog
disables quote/submit. Production behavior and Owner approvals in #12 remain
unchanged. #45 owns future Snap handoff; #36 owns current protected booking status.
This UI accepts only the current `NOT_INTEGRATED` creation-receipt contract.

Native labels, required fields, keyboard controls, live feedback, readable terms,
44px targets and noindex metadata support the form journey. Static page HTML
contains no customer data; API transport is same-origin, no-store, bounded by
timeouts and refuses redirects. The API response decoders project known fields.

Four unit cases cover exact amounts, mismatched/unsafe quote and receipt rejection,
stable request/key transport and safe error classification. The production-browser
journey covers missing catalog/reload, one/four-day periods, delivery conditional
fields and WIB from a different timezone, DP/full invalidation, stale responses,
optional fields/required consent, uncertain same-key retry, known conflicts,
expiry receipt, no private storage, noindex, and 320–1440px overflow. Run
`npm run check` and `npm run smoke --workspace fe`. Optional `CHECKOUT_SCREENSHOT`
sets a filename prefix for desktop/mobile synthetic-fixture screenshots.
