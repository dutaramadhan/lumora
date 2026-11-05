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

Use utilities directly for simple markup. Repeated component-family styles live
in adjacent `*.styles.ts` files as complete literal class strings. These are plain
maps, not a runtime styling framework. Reuse shared controls instead of copying a
whole button/field/dialog utility list into screens.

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

Run browser journeys covering controls, keyboard/modal focus, session privacy,
Owner drafts/approval and precise rupiah, gallery/mobile navigation and recovery
states. Responsive checks cover 375/390/430/768/1024/1440 px. Inspect screenshots
too: interaction tests alone do not prove visual equivalence or Owner approval.

References: [Tailwind Next.js installation](https://tailwindcss.com/docs/installation/framework-guides/nextjs),
[omitting Preflight](https://tailwindcss.com/docs/preflight#disabling-preflight),
[class detection](https://tailwindcss.com/docs/detecting-classes-in-source-files).
