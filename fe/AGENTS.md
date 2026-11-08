<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Lumora boundaries

Follow the repository-root `AGENTS.md` and `docs/` sources of truth. Next.js owns
presentation and API consumption only. All authoritative inventory, pricing,
payment verification, authorization and persistence belong to the Express
backend in `be/`. Do not add a second business API through Route Handlers or
Server Actions. Public pages consume only backend-published content. Admin presentation
uses the backend-verified session provider; Express remains the authority. Keep
private records out of admin Server Component/HTML payloads; fetch them through
the authenticated client after verification. See `docs/development/ADMIN_SESSION.md`.

Use Tailwind utility classes directly in JSX/TSX as the primary styling approach.
Keep simple variants near their component. Use `styles.ts` only when variants or
complex styling gain a concrete readability/reuse/maintenance benefit; neither
one styling file per component nor eliminating all such files is a goal.
Prioritize simplicity, readability, consistency and maintainability; avoid
unnecessary abstraction and over-engineering. Follow `docs/development/STYLING.md` for theme,
literal class variants, base styles and visual verification. Reuse shared UI
controls. Preserve the global admin privacy shield and native accessibility.
