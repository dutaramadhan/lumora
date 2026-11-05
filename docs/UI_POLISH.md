# UI polish #87 — implementation and review

The Owner requested a more distinctive UI that remains clean. Following the
reviewable proposal, supplied references, date/shared-stock decisions and
“buat sekalian lanjut” instruction on 5 November 2026, the existing customer and
Admin/Owner screens adopt that direction. The [audit/proposal](proposals/0087/README.md)
is retained as design history; the application is authoritative for implemented
states. Final visual review is still required before merge/closure.

## What changed

- Customer pages use a narrower content rhythm, stronger responsive hero,
  editorial italic accent, an honest curved empty-photo placeholder, white/cream
  information panels, four rental steps and a three-column dark footer. Actual
  approved images stay contained; no fabricated product image is added.
- Published product names, specifications, precise rupiah and policy text still
  come from the existing API client. The home summary identifies the exact
  duration of its displayed rate, without extrapolating prices or claiming a
  daily minimum. Unknown facts remain visibly unavailable.
- Terms/privacy use a bounded white reading panel. No invented legal copy,
  testimonial, contact, social link, font file or license dependency is added.
- The availability teaser is explicitly unavailable: its native controls and
  button are disabled, and it sends no request/hold or simulated stock result.
  Functional one-day/range selection/search belongs to #30/#34. The standalone
  proposal's interactive radio example is not the production search feature.
- The admin shell uses a brown sidebar with a cream selected item, restrained
  heading sizes and visible keyboard focus. Existing links, role restrictions,
  mobile navigation, session lifecycle and private-data shield are retained.
- Login and user access get stronger panel/row composition. Existing form
  actions, confirmation, pagination, loading/error and role behavior are retained.
- Owner product/settings forms have named visible sections and anchor navigation,
  with version/purpose metadata. All fields/errors stay in the document. Save and
  approval remain separate, with dirty/busy/incomplete guards and native disabled
  fieldsets. No wizard, autosave or sticky toolbar obscures controls.

## Navigation and state guarantees

Same-origin/path/query links with a section hash navigate within the current
document without prompting to discard drafts. Product and settings anchors move
focus to named sections. Leaving the document still asks to discard edits;
browser unload and existing session/role cleanup behavior remain unchanged.
Anchor tests assert retained field values, disabled approval and no mutation.

The UI does not own pricing, RBAC/CSRF, inventory locking, provider verification
or persistence. Backend/data-client commands, money types, version snapshots and
Blob preview cleanup are unchanged. The only behavioral adjustment is safe
same-document section navigation. No API/schema or launch gate is changed.

## Related backlog

At the Owner's request, package follow-ups [#91](https://github.com/dutaramadhan/lumora/issues/91)
and [#92](https://github.com/dutaramadhan/lumora/issues/92) were created. Clarifications
were added to #12/#28/#29/#30/#32/#34/#35/#36/#87. These issues remain Open;
#25/#26/#27 remain Closed. The [package/availability plan](PACKAGE_AVAILABILITY_PLAN.md)
records the inclusive-day mapping and shared standing pool. Actual package
implementation, final contents/prices, accessory inventory and release timing
are outside this UI change. No independent issue was implemented in parallel.

## Verification and remaining review

Run `npm run check` and `PLAYWRIGHT_CHANNEL=msedge npm run smoke --workspace fe`
locally (CI uses Chromium). Stop an existing Next development server for this
checkout before smoke, then restore it afterward. Existing journeys exercise
29 primitive checks, 23 session checks, product/settings/photo approval and
privacy/recovery, precise money, public catalog/gallery/legal and six widths.

Additional checks cover named section navigation with dirty forms, retained
values/no mutation, disabled availability labels/controls and single-line step
numbers at 375/390/430/768/1024/1440. A one-off compiler audit recognizes all
static utility candidates; build success alone is not utility validation.

Screenshots use synthetic intercepted API responses, not real private accounts
or approved commercial content. Compare the `before-*` and `after-*` images in
[the review assets](proposals/0087/assets/). Empty/error/long-content captures
complement populated editor journey screenshots. These browser fixtures do not
replace PostgreSQL transaction tests or full WCAG/device certification.

Recorded local results for this change: `npm run check` passed (37 tests plus
lint/format/strict types); frontend build and all six smoke tests passed in Edge.
An additional production-browser capture pass checked 11 representative
route/state cases at six widths (**66 overflow/unique-ID checks**, zero capture
mutations). The compiler recognized all 304 static utility candidates audited.
Normal local frontend was restored at port 3000 after testing; the temporary
production capture server on 3100 was stopped.

| Area                | Before                                                                                                                     | Actual implementation                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Home, desktop       | [Before](proposals/0087/assets/before-home-desktop.png)                                                                    | [After](proposals/0087/assets/after-home-desktop.png)                                                                                |
| Home, mobile        | [Before](proposals/0087/assets/before-home-mobile.png)                                                                     | [After](proposals/0087/assets/after-home-mobile.png)                                                                                 |
| Product             | [Before](proposals/0087/assets/before-product-desktop.png)                                                                 | [After](proposals/0087/assets/after-product-desktop.png)                                                                             |
| Login               | [Before](proposals/0087/assets/before-login-mobile.png)                                                                    | [After](proposals/0087/assets/after-login-mobile.png)                                                                                |
| Owner product       | [Before](proposals/0087/assets/before-owner-product.png)                                                                   | [After](proposals/0087/assets/after-owner-product.png), [populated fixture](proposals/0087/assets/after-owner-product-populated.png) |
| Settings            | [Before](proposals/0087/assets/before-settings-mobile.png)                                                                 | [After](proposals/0087/assets/after-settings-mobile.png), [populated fixture](proposals/0087/assets/after-settings-populated.png)    |
| Users, long content | [Before](proposals/0087/assets/before-users-desktop.png)                                                                   | [After](proposals/0087/assets/after-users-desktop.png)                                                                               |
| Users, empty/error  | [Empty](proposals/0087/assets/before-users-empty-mobile.png), [error](proposals/0087/assets/before-users-error-mobile.png) | [Empty](proposals/0087/assets/after-users-empty-mobile.png), [error](proposals/0087/assets/after-users-error-mobile.png)             |
| Legal               | [Terms](proposals/0087/assets/before-legal-mobile.png), [privacy](proposals/0087/assets/before-privacy-mobile.png)         | [Terms](proposals/0087/assets/after-legal-mobile.png), [privacy](proposals/0087/assets/after-privacy-mobile.png)                     |

Owner review of the actual before/after desktop/mobile result and green CI are
required before merge. Real assets/policies and #12 remain separate prerequisites
for production. The app stays noindex, checkout stays unavailable, and no
inventory/payment correctness is inferred from the visual polish.
