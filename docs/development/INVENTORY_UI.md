# Physical inventory workspace (#51)

Use **Tambah unit** in Inventaris to add a physical unit. Its code is assigned
automatically and the condition form opens immediately. Record its condition
and activate it when ready, or close the form to keep the unit inactive. Only eligible units count toward date availability.

`/admin/inventory` is an authenticated client workspace for the two existing
standing units. Generic HTML/RSC contains no private unit history or image bytes.
The UI uses direct Tailwind utilities and existing controls/native confirmation
dialogs. Express remains authoritative for condition, dates, locks, sessions,
allocation, repair and audit. No new unit, product, tariff or financial writer is
introduced.

## Presentation and commands

- Unit list distinguishes unassessed, GOOD, MINOR_DAMAGE, DAMAGED and activation.
  Neither GOOD nor active means date availability.
- Unit detail loads a Product-serialized summary: current date allocations plus
  any unresolved physical handoff, earliest future live booking across all dates,
  and earliest current/future active maintenance. Old uninspected returns remain
  visible even after the agreed rental period. Links lead to reservation details
  and the existing monthly calendar; no empty-calendar guarantee is made.
- Paginated condition/change, rental, maintenance and photo histories display
  server-provided dates, actor IDs and reasons. Damage deterioration appears in
  condition history. Inspection reports, estimates, charges and repair closure
  remain #54/#56; an absent report is not described as completed inspection.
- Condition/activation, maintenance creation and cancellation consume #31's
  existing commands. Required reason, viewed unit/block version, CSRF and a new
  UUID idempotency key accompany an explicitly reviewed first command.
- Maintenance inputs use first and last occupied day: leaving the last day blank or choosing the same date means one day;
  5–8 November becomes `[5,9)`. No buffer, working hours or pricing is invented.
  Cancellation withdraws a block, never repairs or clears a damaged unit.
- Known first validation/conflict errors preserve editable input. A stale version
  closes the obsolete form and reloads data for a new decision. Unknown outcomes
  freeze body/key; only explicit identical retry is offered, with no automatic
  POST retry. Later failure cannot erase earlier uncertainty. Command receipts
  are immutable evidence, not current state; success triggers fresh reads.
- Same-identity session revalidation preserves open forms/retry keys behind the
  existing privacy shield. Changed identity/role discards them. Unresolved
  commands guard normal internal links/unload; browser history/tab closure can
  still discard memory, requiring inspection of current records before a new
  command. No private browser storage is used.

## Small supporting Express contract

#31 lacked a complete cross-month current/next read and a relation from a private
photo to a physical unit. #51 adds only these supporting boundaries:

| Method / path                              | Contract                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/api/admin/inventory/:unitId/summary` | No query. `{unit,schedule:{current,next,next_maintenance,is_availability:false,physical_readiness:"NOT_ASSERTED"}}`. `current` includes date-live allocations and unresolved handed-over units; `next` is the earliest future live allocation or null. Maintenance is earliest ACTIVE block whose end is after Jakarta today, or null. These fields do not assert handoff eligibility. |
| GET `/api/admin/inventory/:unitId/photos`  | `page`, `page_size` with #31 bounds; `{data:{items},meta:{request_id,pagination}}`. Photo items: id, unit_id, evidence_id, caption, reason, actor_id, UTC created_at.                                                                                                                                                                                                                  |
| POST `/api/admin/inventory/:unitId/photos` | JSON `{version,evidence_id,caption,reason}`; positive unit version, private unarchived EVIDENCE UUID, trimmed caption 1–300 and reason 1–500 characters. Requires CSRF and actor-scoped Idempotency-Key; result `{unit,photo}`.                                                                                                                                                        |

Reads and photo attachment use the shared Product-first transaction and current
actor/session authorization, followed by deterministic unit/media locks. Photo
attachment checks replay before version and commits relation, version bump,
redacted audit and immutable original receipt together. It may document an
allocated unit without altering its condition or physical inspection. Duplicate
evidence attachment is `409 INVALID_STATUS_TRANSITION`; stale unit is
`409 INVENTORY_VERSION_CONFLICT`; wrong/archived/missing media is
`400 INVALID_REQUEST`. Existing role, JSON, origin and CSRF guards apply. No
customer/contact/payment fields or browser-supplied file URLs enter these reads.

The UI first uploads original JPEG/PNG/WebP through #24's bounded private EVIDENCE
endpoint (5 MiB), then separately reviews attachment. A successful upload alone
does not attach or change unit state. Unknown upload results are never retried
automatically; the UI asks for operator inspection. Unattached uploads remain
private and retained. There is no arbitrary delete/purge. Private image content
uses authenticated no-store Blob fetches, MIME/size checks and revoked object
URLs on hide/unmount/session identity changes; no image optimizer/public URL.

## Migration and rollout

Additive `202611090001_inventory_photos.sql` creates append-only `inventory_photos`
with unit/media/user FKs, unique evidence identity, actor/reason/caption/time,
indexes and a trigger requiring unarchived EVIDENCE at attachment. Original media
kind/bytes remain protected by #24. Later archive retains every reference and
private original. UPDATE/DELETE are rejected. Previous applied migrations and
business data are untouched; no photo or policy is seeded.

Deploy the reviewed migration before backend startup; inventory schema readiness
now requires the photo table. Ordinary production startup performs no DDL.
Empty-foundation down/up is supported; populated or later-domain rollback refuses
and requires forward repair. Use the existing migration commands, never reset or
CASCADE. This addition does not approve scheduling; #12 still gates production
maintenance and repair closure remains #54.

## Verification

```powershell
npm run check
# TEST_DATABASE_ADMIN_URL points only to a disposable-test cluster:
npm run test:contracts --workspace fe
npm run test:db --workspace be
# Stop this checkout's next dev first; select/install a Playwright browser:
npm run smoke --workspace fe
```

Client tests reject wrong scope, malformed/duplicate pages, false availability,
incorrect command receipts and unsafe new-key retries. Four new real HTTP/PG
contracts cover conflicts, history and original-receipt replay versus current
state; private photo scope/audit/CSRF/immutability and rollback on audit failure;
concurrent version writers; and migration down/up/refusal. Existing inventory
contention and payment suites continue to protect the shared allocator.
The production browser journey covers empty/error/recovery, current/next links,
conflicts/stale version, lost-response identical retry across session revalidation,
maintenance policy rejection/date normalization/cancel Escape, history pagination,
private upload/attachment/preview, role-change cleanup and no browser storage.
Widths 375/390/430/768/1024/1440 are checked for page overflow; optional ignored
screenshots use `ADMIN_INVENTORY_SCREENSHOT`. Synthetic fixtures do not approve
business policies or production activation. Owner visual review and whole-release
accessibility remain separate.
