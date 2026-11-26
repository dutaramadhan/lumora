# Hosted preview with Vercel, Render and Supabase

Deploy the same reviewed commit to both Node services. Use isolated preview
data and a separate Supabase project. This setup verifies hosted catalog,
HTTPS, Owner login and Admin workflows. Customer checkout and live payment
activation require the remaining launch work in #12 and #68.

## Vercel backend and frontend projects

For a Vercel-hosted backend, import the repository as a separate project with
root directory `be` and the Express preset. Enable source files outside of the
root directory during the build so Vercel can use the npm workspace and root
lockfile. Select Node.js 22.x. [Backend project configuration](../../be/vercel.json)
runs `npm ci --include=dev --engine-strict=false` from the workspace root.
This installs the workspace build tools and allows Vercel's managed Node/npm
patch versions. CI still uses the pinned toolchain. The Express entry point is
`be/index.ts` and Vercel handles the HTTP listener.

Apply the database migrations below before testing a deployment. In the backend
project, set `DATABASE_URL` to the runtime connection URI, `PUBLIC_ORIGIN` to
the exact HTTPS frontend origin, and `SESSION_SECRET` to a random secret of
at least 32 bytes. Leave `LUMORA_LOCAL_SANDBOX` unset. Use separate Preview and
Production environment values. In the frontend project, set `LUMORA_API_ORIGIN`
to the exact backend HTTPS origin and redeploy the frontend.

Verify `/api/health` directly and through the frontend, then test Owner login
through the frontend. Start with a separate Preview database and unset Midtrans
credentials. The Vercel entry point serves HTTP requests without starting the
persistent reconciliation worker. A scheduled reconciliation integration and
live payment acceptance remain release work. See [Express on Vercel](https://vercel.com/docs/frameworks/backend/express).

## Supabase PostgreSQL

1. Create a dedicated project. Lumora uses PostgreSQL in the `lumora` schema.
   Leave that schema outside Supabase's exposed Data API schemas. Keep Auth,
   inventory and payment operations in Express.
2. Use the direct PostgreSQL connection when reachable or the shared
   **Session pooler** for IPv4. Apply migration history with a dedicated
   migration connection. It holds a PostgreSQL session advisory lock, so use
   a connection that preserves the session.
3. Require TLS with hostname verification. Configure the connection URI with
   `sslmode=verify-full` and provide the appropriate CA chain to Node if required
   for the chosen endpoint. Never turn off verification.
4. In a clean checkout of the release commit, install pinned dependencies,
   build the backend, and run the migration command before starting Render.
   Set the migration URI using a local secret manager or an untracked
   environment file. For later releases take a backup first.

   ```sh
   npm ci
   npm run build --workspace be
   npm run db:migrate:release --workspace be
   ```

5. Store the runtime connection string separately from the migration URI.
   For production, use a dedicated runtime login limited to the necessary
   `lumora` schema objects and without schema-changing privileges. Verify
   the runtime role against staging before promotion. Grant the runtime role
   `USAGE` on `lumora.inventory_unit_number_seq` for adding inventory units. Both URIs are
   backend-only. Browser code does not need a Supabase API key.

## Render Express service

Import the root [Render Blueprint](../../render.yaml) and keep the repo root
as the service root so npm can resolve both workspaces. The blueprint selects
the Free preview plan, disables automatic deploys, listens on Render's
`PORT`, and probes `/api/health`. It generates a backend-only session secret.

Set `DATABASE_URL` to the runtime URI and `PUBLIC_ORIGIN` to the exact HTTPS
hostname where users will browse the frontend, for example
`https://lumora-preview.example.com`. Choose one stable frontend alias so the
backend can enforce exact Origin for login and mutations. Apply migrations
before each manual deploy. Render Free has no pre-deploy command, and the
build and startup commands perform no database changes.

The backend build should pass and direct `/api/health` should report 200
before testing Vercel. Keep Midtrans credentials empty for the initial
preview. Enable provider testing through a separately reviewed environment
and the [payment acceptance guide](PAYMENT_ACCEPTANCE.md).

## Vercel Next.js project

Import the same repo, choose `fe` as Root Directory and use the Next.js
preset. Enable **Include source files outside of the Root Directory in the
Build Step** so Vercel can resolve the root workspace lockfile and tooling.
Use the repo-pinned Node 22 line and npm release for installation. Configure
`LUMORA_API_ORIGIN` to the HTTPS Render origin, with no path or credentials,
and redeploy. Next forwards `/api/*` unchanged. Keep all database and payment
secrets out of the frontend project.

Check the public origin after deploying:

- Frontend home and `/api/health` return 200 through Vercel.
- Logged-out `GET /api/admin/me` returns 401. After bootstrap with the verified
  preview DB target, Owner login succeeds and the host-only session cookie
  has `Secure`, `HttpOnly` and `SameSite=Lax`.
- Authenticated requests and mutations use the Vercel origin. Requests with
  a different Origin fail. Protected responses remain `no-store`.
- Checkout remains gated. Seed or publish only clearly labeled preview
  data for catalog and Admin walkthroughs.

Vercel Hobby covers personal, noncommercial use. Render Free sleeps on idle,
and Supabase Free projects can pause after inactivity. Plan for paid or
otherwise suitable hosting, operational alert delivery, provider callbacks,
and a tested restore process before serving real customers.

See [Vercel monorepos](https://vercel.com/docs/monorepos/monorepo-faq),
[Vercel Hobby](https://vercel.com/docs/plans/hobby),
[Render deploys](https://render.com/docs/deploys),
[Render Free](https://render.com/docs/free), and
[Supabase SSL](https://supabase.com/docs/guides/platform/ssl-enforcement).
