# Accessible UI primitives — issue #22

Implementation record for PRD FR-05/FR-06 and DESIGN §§2, 7.2–7.4. Exact colors, type sizes and brand treatments remain a proposal for design review; no business policy or final brand asset is approved here.

## Scope and use

`fe/src/components/ui/controls.tsx` provides `Button`, `TextField`, `SelectField`, `CheckboxField`, `StatusBadge` and `Feedback`. `dialog.tsx` provides a controlled native `Dialog`. Tailwind utilities live beside their markup; small button/tone variant maps and the shared input/select class string are local to `controls.tsx`. Reusable `@theme` tokens remain in `app/globals.css`. See [STYLING.md](STYLING.md) for configuration, conventions and migration scope.

The existing `/admin/settings/users` screen consumes these components. It asks for confirmation before sending an access command, showing email, role, active state and the session-revocation warning. Cancel/Escape retains form input and sends no command. Passwords never appear in the confirmation. Saving, authorization and audit remain in the existing Express API. No demo/gallery route or additional product workflow is shipped.

- `Button` defaults to `type="button"`; forms explicitly request `type="submit"`. Variants: primary, secondary and danger. `pending` disables native activation, sets `aria-busy` and shows Indonesian pending text. Name actions explicitly; icon-only controls are not introduced.
- Form controls retain native validation/keyboard behavior. Labels target stable explicit/generated IDs. Hints and supplied errors are linked with `aria-describedby`; errors set `aria-invalid` and alert semantics. Caller descriptions are preserved. Required labels include `(wajib)`. Screens own validation and business/server messages; primitives do not infer API rules.
- `StatusBadge` needs meaningful text and only styles it; it never turns a browser event into verified payment/booking state. Static badges are not live regions. User cards show `Aktif`/`Nonaktif`, independently of color.
- `Feedback` distinguishes loading, empty, notice and error: polite status regions for the first three, alerts for errors. Callers supply truthful Indonesian text and any recovery controls. A failed API call must not become an empty/success result.
- `Dialog` uses native `showModal()`, a visible labelled heading and concise linked description. Focus starts on the heading; native modality makes the background inert. A small Tab/Shift+Tab boundary handler keeps the sequence inside the dialog. Escape/visible cancel dismiss; closing restores the invoker's focus, with a caller-provided fallback if it is disabled/disconnected. The access form uses its heading while saving. One modal at a time; nested stacks/custom menus/date pickers remain outside this issue.
- Button/input/select targets are at least 44 px high; checkboxes have a 44 px-high associated label target. Layouts wrap, dialogs scroll within the viewport, and focus uses a visible 3 px brown outline. Reduced motion removes button transitions. No autoplay/entrance animation/spinner is needed.

## Palette and typography

Ivory `#FCFAF6`, white surfaces, dark-brown `#4A3428` actions and restrained gold `#B99152` accents follow DESIGN's proposal. Gold is decorative, not body text or a focus indicator. Controls use a stronger `#8B7A6B` border; the proposed light divider is insufficient as their sole boundary. Warning text is darkened from proposed `#A56824` to `#805017`. These are accessibility adjustments, not final brand approval.

Computed sRGB contrast (rounded):

| Pair                                    |   Ratio |
| --------------------------------------- | ------: |
| Body `#2A2522` / ivory                  | 14.53:1 |
| White / primary brown                   | 11.58:1 |
| Muted `#746A63` / white                 |  5.27:1 |
| Disabled/neutral text / cream `#F5EFE6` |  4.61:1 |
| Control border / white                  |  4.12:1 |
| Success `#326B4F` / `#EDF6F0`           |  5.68:1 |
| Warning `#805017` / `#FFF5E5`           |  6.32:1 |
| Error `#A3443E` / `#FFF0ED`             |  5.48:1 |
| Info `#406985` / `#EDF4FA`              |  5.29:1 |

Browser checks inspect computed text/background contrast (4.5:1 for current rendered text), control borders (3:1), focus and touch targets. Decorative gold/dividers do not communicate state alone. This is scoped evidence, not a full WCAG certification.

Headings use `Georgia, serif`; body/control text uses `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`. These are browser/OS-provided fonts. No font files are downloaded, embedded, copied from an OS or redistributed; no remote font/CDN request is added. Proposed Cormorant Garamond/Inter assets are not bundled. Adopting them requires recorded licensing, hosting and final design review.

## Verification and sources

`npm run smoke --workspace fe` builds the app, serves production/development modes, and runs Playwright against the production access screen with deterministic `/api/admin/*` responses. Checks cover loading/empty/error/permission, label/error links, native validation, pending activation, confirmation/cancel/Escape, focus/inertness/restoration, reduced motion and widths 375/390/430/768/1024/1440 px. Backend authority/persistence remain separately tested with PostgreSQL; mock browser responses are not end-to-end backend evidence. CI installs pinned Playwright's Chromium; missing browsers fail instead of silently skipping. Local verification may use installed Edge (`PLAYWRIGHT_CHANNEL=msedge`) or Chrome (`chrome`). README has setup commands.

References: [W3C H102: native modal dialog](https://www.w3.org/WAI/WCAG22/Techniques/html/H102), [WAI-ARIA modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/), [Playwright browsers](https://playwright.dev/docs/browsers). Screen-reader/device diversity, approved real content and full journey QA remain #66 and the owning feature issues.
