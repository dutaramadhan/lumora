# Frontend styling — Tailwind CSS

The Owner requested the Tailwind migration on 5 November 2026 as a preparatory
slice of #87. All five CSS Modules have been replaced with Tailwind utilities:
customer pages/gallery, admin shell/sign-in, shared controls/dialogs, Owner editor
and user access. The existing visual direction and business behavior are retained.
The broader visual proposal and Owner review in #87 remain outstanding; adopting
Tailwind does not approve new brand tokens or complete UI polish.

## Build and configuration

- `fe/package.json` pins Tailwind CSS and `@tailwindcss/postcss` to 4.3.4 and
  PostCSS to 8.5.32. The root workspace lockfile records the dependency graph.
- `fe/postcss.config.mjs` enables the Tailwind plugin. Next.js runs it during
  development and production builds. No CDN or runtime CSS engine is used.
- `fe/src/app/globals.css` imports theme/utilities, scans `fe/src` explicitly
  with `source('..')`, and defines Lumora tokens using `@theme`. There is no
  Tailwind v3 configuration file or `content` array.
- Preflight is deliberately omitted to retain native form, heading, paragraph
  and dialog defaults. Global defaults are in `@layer base`, below utilities.
  Enabling Preflight later requires a separate visual/behavior review.
- Install development dependencies before building (`npm ci`); Tailwind is a
  build dependency. Do not use `--omit=dev` before the frontend build.

From the repository root:

```sh
npm ci
npm run dev --workspace fe
npm run check
npm run smoke --workspace fe
```

Browser setup and the local Express proxy follow the root README. Smoke starts
its own development server; stop an existing `next dev` for this checkout before
running it, then restart the local app.

## Authoring conventions

Owner-confirmed convention (5 November 2026): use utility classes directly in
JSX/TSX as the primary approach for layout, spacing and individual elements.
Prioritize simplicity, readability, consistency and maintainability. Do not
create a companion `styles.ts` for every component or screen.

A `styles.ts` file is allowed when managing variants or complex styling provides
a concrete benefit, such as making a substantial shared treatment easier to
understand and maintain. Keep simple variants near their consuming component.
Choose based on the component's actual complexity; neither extracting every
class list nor eliminating every `styles.ts` file is a goal. The five style maps
from the initial migration were removed because those cases did not need the
extra separation, not because separate styling files are prohibited.

Keep small variant maps next to their consuming component: `Button` variants and
status tones live in `controls.tsx`. The input/select class string is local to
that file because both controls share the same treatment. Reuse shared controls
instead of copying whole button/field/dialog class lists into screens.

Extract a component when it centralizes a repeated treatment with a clear
purpose. `ActionLink` shares customer CTA styling between navigation and content;
the screen-local `ContentSection` shares repeated section spacing and heading
hierarchy. Simple wrappers and short utility lists can remain inline. Avoid
unnecessary abstraction and over-engineering; do not add generic layout
frameworks or variant libraries without a concrete need.

```tsx
<section className="grid gap-4 rounded-card bg-surface p-4 text-text">
  <h2 className="font-heading">Informasi produk</h2>
</section>
```

- Prefer semantic tokens (`bg-primary`, `text-danger`, `rounded-control`,
  `font-heading`). Palette, contrast and font rights remain documented in
  [UI_PRIMITIVES.md](UI_PRIMITIVES.md).
- Use standard layout/spacing utilities where equivalent. Arbitrary values
  preserve exact dimensions, clamp expressions, grid tracks and fractional rem
  spacing; do not round dimensions merely to fit a scale.
- Keep classes complete and literal. Select complete variants from a map; never
  construct `bg-${tone}`. No safelist or browser-side style generation is needed.
- Put classes on the element they style when its markup is owned locally.
  Descendant selectors remain appropriate for deliberate shared boundaries,
  such as section typography or focus inside a dialog with caller-owned content.
  Prefer built-in variants (`disabled:`, `focus-visible:`, `aria-invalid:`,
  `aria-pressed:`) over equivalent arbitrary selectors.
- Class string order does not determine the CSS cascade. Avoid competing
  shorthand/longhand declarations: `font: inherit` can override font weight and
  `border` can override variant border colors. Without Preflight, use
  side-specific border styles for dividers; `border-solid` on every side can
  expose default border widths.
- Preserve customer breakpoints at 48/64rem, the inclusive admin breakpoint
  `width <= 55rem`, native ARIA states, disabled/focus-visible/reduced-motion
  variants and dialog backdrops.
- Global CSS is limited to theme/base rules. The privacy shield
  `[data-admin-hidden='true'] [data-admin-private]` retains
  `visibility: hidden !important`; never expose private records during session
  verification.
- Tailwind owns presentation. Express retains RBAC, CSRF, pricing, inventory,
  payment verification and persistence. No API/schema changes accompany this
  migration.

## Verification

The customer booking screen (#36) adds an independent
`[data-booking-hidden='true'] [data-booking-private]` visibility shield. This
global privacy rule hides records synchronously during session revalidation;
it is separate from the Admin shield and must survive styling changes.

Run browser journeys covering controls, keyboard/modal focus, session privacy,
Owner drafts/approval and precise rupiah, gallery/mobile navigation and recovery
states. Responsive checks cover 375/390/430/768/1024/1440 px. Inspect screenshots
too: interaction tests alone do not prove visual equivalence or Owner approval.
The upload journey checks inherited font size, minimum target height and visible
focus to guard the malformed upload class found after the initial migration.
Build success alone is insufficient: Tailwind can silently ignore invalid class
names. Review bracket/variant syntax and generated/computed styles when changing
arbitrary utilities; frontend lint/type checks do not validate every utility.

Because Preflight is omitted, `border-t border-solid` can leave the browser's
initial medium border width on the other three edges. Use an edge-specific style,
for example `border-t [border-top-style:solid] border-border`, for a top divider.
Use `border border-solid` when all four edges are intended. #50's reservation and
calendar dividers were visually checked for this native-default interaction.

References: [Tailwind Next.js installation](https://tailwindcss.com/docs/installation/framework-guides/nextjs),
[omitting Preflight](https://tailwindcss.com/docs/preflight#disabling-preflight),
[class detection](https://tailwindcss.com/docs/detecting-classes-in-source-files).
