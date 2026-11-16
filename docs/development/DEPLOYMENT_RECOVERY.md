# Same-origin deployment and recovery (#67)

For a hosted walkthrough, use the
[Vercel, Render and Supabase preview setup](HOSTED_DEPLOYMENT.md).

Use the reviewed release commit and pinned Node/npm versions. Build both
workspaces in a clean environment with `npm ci` and
`npm run build --workspaces --if-present`. Publish the Next build, Express
build and compiled migration artifact together. Keep secrets in the backend
service or migration job's secret store. Build the frontend without access
to backend secrets. Never mount the backend environment file into Next.

## Routing and release

1. Provision isolated PostgreSQL databases and credentials for staging and
   production. Keep the operating-system listeners private. Start Next on
   127.0.0.1:3000 and Express with `HOST=127.0.0.1` and `PORT=3001`.
2. Configure [the Caddy template](../../deploy/Caddyfile) with
   `LUMORA_HOST` set to the approved public DNS name. Allow inbound HTTPS
   and certificate issuance as required by the environment. The template
   preserves the full `/api` path, including the webhook, and forwards other
   paths to Next. Do not enable shared caching for protected routes.
3. Set Express `PUBLIC_ORIGIN` to the exact external HTTPS origin and
   `NODE_ENV=production` for a production-shaped stack. Keep the backend
   session secret and database URI private. The backend uses an exact Origin
   check and does not trust arbitrary forwarded client headers. Verify
   same-origin login, Secure/HttpOnly/SameSite cookie attributes, no-store
   and HTTPS request delivery in the target environment. The shared proxy
   source can share a throttle bucket. Do not relax throttling to compensate.
4. Take and verify a backup before release. Run
   `npm run db:migrate:release --workspace be` as a separate release job
   against the intended database. Start or restart workers and app processes
   only after migration success. Check HTTPS page and API readiness before
   opening traffic. Run exactly the worker instances intended for this release.

Local development sandbox is loopback-only and uses its marked database and
sandbox keys. Provider-enabled staging uses separate sandbox credentials and
data. This release has a sandbox-only Midtrans adapter and production checkout
policy gates. A production-shaped rehearsal can verify TLS and routing.
Live provider credentials, approved scheduling, and production webhook
delivery must be validated before booking/payment launch.

## Monitoring and incident response

Configure the deployment supervisor and monitoring system to signal these
conditions. Thresholds below are initial operational settings to review in
staging. Route each alert to an operator, with environment and release ID only.

| Signal                          | Initial alert                                                                                                                               | Operator response                                                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Public HTTPS page/API readiness | Three failed probes or an expiring certificate                                                                                              | Check proxy, processes and DB readiness. Keep traffic gated while unavailable.                                                                         |
| Backend process                 | Sustained restart loop, missing process or startup/shutdown error event                                                                     | Check configuration field names and release status. Restart after fixing the cause.                                                                    |
| Task crash                      | Repeated `payment_reconciliation_failed` events                                                                                             | Check worker and DB, then inspect the payment review workspace.                                                                                        |
| Provider failure or stale job   | Repeated provider-unavailable counts, overdue jobs or expired leases from [the read-only SQL probe](../../deploy/reconciliation-health.sql) | Check provider availability and worker health. Let fenced leases recover. Verify money through existing review tools before acting on any reservation. |
| Job needs manual action         | Review queue remains nonempty                                                                                                               | Open Admin Payments and resolve using verified proof.                                                                                                  |

Run the SQL probe with a dedicated read-only monitor and store aggregate counts
only. Leave access logging off unless a redacted configuration is verified.
Do not log request bodies, private query strings, cookies, tokens, or provider
response payloads. Probe TLS, cache and alert delivery on the actual host.

## Backup, restore and rollback

- Take a custom-format `pg_dump` using a compatible PostgreSQL client.
  Keep the archive encrypted and access controlled. The archive includes
  customer data, media and session material. Use your operator secret store
  for credentials and capture the release/hash and backup time separately.
- Restore into a newly provisioned isolated database via
  `pg_restore --single-transaction --exit-on-error --no-owner --no-acl`.
  Set the explicit target connection and verify its identity first.
  Provision roles/grants separately and keep outbound provider calls disabled
  throughout restore validation.
- Verify migration history, record counts and actual ledger, reservation,
  media and audit consistency. In a disaster recovery cutover, revoke restored
  sessions and reconcile external payment activity since the backup before
  lifting the write gate. Record measured recovery time and any data loss
  interval. Confirm retention, recovery targets and alert ownership before
  launch.
- Roll back application artifacts only after verifying schema compatibility.
  For incompatible populated migrations use forward repair. A backup restore
  replaces newer data and requires a separate operator decision, a preserved
  current snapshot, reconciliation, and a controlled cutover.

## Reproduce the isolated drill

Set `TEST_DATABASE_ADMIN_URL` to the disposable local PostgreSQL cluster.
Supply `pg_dump` and `pg_restore` on PATH, or set `LUMORA_PG_BIN` to their
directory. Run `npm run test:backup-restore --workspace be` from the root.
The drill creates separate test source and target databases. It compares
users, bookings, units, payment projections, media checksums, an exact expense
and audit rows, then checks that migrations are a no-op on the restored copy.
It removes the test databases and temporary archive.

## Local verification

- PostgreSQL 17 restored the synthetic fixture into an isolated database. The
  entire drill, including setup, reconciliation and cleanup, took 5.2 seconds
  on the local workstation. The restored DB passed readiness, migration replay
  applied zero changes, and the health probe returned zero outstanding tasks.
- Caddy 2.11.9 validated the template. Through a single loopback HTTPS origin
  with explicit local CA trust, Next `/` and Express `/api/health` returned 200,
  unauthenticated `/api/admin/auth/session` returned 401, and a malformed POST
  to `/api/webhooks/midtrans` returned 400.
- On the target host, verify certificate issuance, production-shaped sign-in,
  sandbox notification delivery from Midtrans, and alert delivery to operators.
  Measure recovery with realistic data volumes before setting a recovery target.
