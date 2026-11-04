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
Server Actions. Current `/` and `/admin` pages are placeholders; they do not
implement customer booking or authenticated administration.
