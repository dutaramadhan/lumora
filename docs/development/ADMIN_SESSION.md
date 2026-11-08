# Admin shell and session presentation — issue #21

Express remains authoritative for authentication, live role/active state, CSRF and every business command. This issue consumes the existing #19/#20 API; it adds no database schema, customer account, Next Route Handler or Server Action.

## Routes and navigation

`/admin/login` is the dedicated sign-in entry. Visiting any known protected admin page without a verified session shows the same recoverable sign-in form at that URL. Successful inline sign-in resumes that page; the dedicated login entry opens `/admin`. Arbitrary `next`/return URLs are not consumed.

The protected route group supplies desktop sidebar/top bar, mobile expandable navigation, skip link, current-page indication, breadcrumbs and keyboard focus to the new content. Escape closes the mobile menu and returns focus to its toggle. All PRD navigation areas have actual routes: Dashboard, Produk, Reservasi, Kalender, Inventaris, Pelanggan, Pembayaran, Pengiriman, Pengembalian, Pengeluaran, Laporan, Pengaturan and Akses pengguna. Unimplemented business areas explicitly say they are unavailable; they show no invented metrics or customer data. Their owning backlog issues still implement the actual screens.

Product/report/settings/user sections are Owner-only under the current PRD/default-deny role matrix; no extra Admin permission grants are invented. Other operational sections support Admin and Owner. Direct navigation to an owner-only page as Admin produces a permission message and no private children/API fetch. New detail routes must explicitly extend the navigation/permission policy. These controls are presentation; Express independently checks every request and transaction.

## Session lifecycle and privacy

- `AdminSessionProvider` verifies `/api/admin/me` before mounting private screens. Initial/server-rendered HTML and RSC payloads contain only static presentation, not personal records or a client-supplied session claim. Future admin Server Components must preserve this boundary; private data is fetched through the authenticated client after verification.
- Password login uses the existing same-origin JSON endpoint and browser-managed HttpOnly cookie. Password input clears when submitted; no credentials/session/CSRF/user records are written to localStorage, sessionStorage, URLs or application logs. The CSRF value stays in memory. Native field autocomplete supports username/current-password.
- Shared typed transport enforces same-origin `/api/admin/`, no-store, redirect rejection, safe error decoding, caller cancellation and a 15-second request deadline. Mutation clients explicitly attach the verified CSRF token. Login/logout/me DTOs are decoded; arbitrary backend error messages/stacks are never shown.
- Private API 401 immediately hides/unmounts private content and shows sign-in. 403 rechecks the live identity/token/role; it never automatically repeats a mutation. Stale authorization responses from a previous request context cannot invalidate a newly established session. Self-edit in user access invalidates the local context after the backend revokes its sessions.
- Route changes, window focus, visible-tab return, `pageshow` and a token-free BroadcastChannel notification revalidate the session. Visible authenticated tabs also check `/me` every 60 seconds. The backend enforces expiry on every API call; the UI does not claim instant server push or invent an expiry deadline not present in the API.
- A synchronous privacy shield hides the private subtree on `pagehide`/hidden-tab events, before a history/BFCache restore is trusted. Foreground revalidation keeps the existing subtree hidden until verified; same-identity verification preserves in-progress form state. A changed identity/role remounts the private subtree; expired/failed verification unmounts it and clears screen state. Private list requests abort on unmount. A failed or already-dispatched mutation is never claimed to have been undone by frontend cancellation.
- Logout removes private screens before waiting for the server and sends POST with CSRF. Verified success (or an already invalid session/401) clears the local context and notifies other tabs. Network failure keeps content hidden and offers explicit logout retry, without claiming successful server revocation. A CSRF failure requires a fresh session check before another logout attempt. Other tabs receive only `changed`, never tokens/PII; unsupported BroadcastChannel falls back to focus/lifecycle/poll checks.

## Local and production origin routing

Configure root backend `.env` using the existing database/auth instructions, with `PUBLIC_ORIGIN=http://127.0.0.1:3000` when that is the browser origin. Initialize the Owner using the existing secure bootstrap procedure. Configure `fe/.env.development.local` separately:

```dotenv
LUMORA_DEV_API_ORIGIN=http://127.0.0.1:3001
```

Run backend/frontend npm dev commands in separate terminals. Open `http://127.0.0.1:3000/admin/login`. The opt-in Next development rewrite forwards `/api/*` to Express and preserves the browser origin/cookie flow. The setting accepts only an HTTP loopback origin without userinfo/path/query/fragment and is ignored outside development. It is backend-routing configuration, not a `NEXT_PUBLIC_*` secret and not a second business API. Without the setting, standalone Next still has no API proxy.

Production builds/start ignore the development proxy even if the variable is present. The deployment reverse proxy must route pages to Next and `/api/*` to Express on the approved HTTPS origin (#67). Do not expose backend credentials or enable blanket trusted-forwarded-header handling to solve local integration problems.

## Evidence and limitations

Unit tests exercise typed login/logout/me, CSRF, malformed responses, bounded errors, cancellation, stale authorization events, navigation roles and development-proxy validation. Production browser checks cover login failure/rate limit, recovery, required navigation, mobile/keyboard, CSRF refresh without replay, live role change, lifecycle privacy, logout failure/retry, cross-tab logout, back navigation and empty browser storage. API responses in these browser checks are controlled; backend authorization/persistence remain separately verified with PostgreSQL. Local implementation validation also performed a real browser → Next dev proxy → Express → disposable PostgreSQL login/private user-list/logout round trip, checking HttpOnly cookie issuance/removal plus session revocation/audit.

Static placeholder sections are not completed operational dashboards. Full real-content/device/assistive-technology QA remains #66; final production proxy/TLS/trusted-proxy/backup configuration remains #67. Exact styling remains DESIGN's proposal.
