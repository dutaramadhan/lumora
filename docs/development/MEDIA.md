# Media storage and access (#24)

Express owns processing, storage and access. Bounded PostgreSQL `bytea` storage keeps originals, derived previews, approvals and audit atomic and covered by one backup workflow. This is a minimal MVP choice for one product/two units; no public filesystem or second storage service is introduced. Browser filenames, file paths and caller-supplied URLs are never storage keys.

## Upload and processing

`POST /api/admin/media/product` requires Owner; `/api/admin/media/evidence` permits Admin/Owner. Send binary bytes directly as the body, with `Content-Type: image/jpeg`, `image/png` or `image/webp` and the existing session cookie, exact Origin/Referer and CSRF header. This is not multipart/base64 JSON. Success is 201 with the common envelope and safe metadata `{id,kind,version,archived,published,alt,width,height}`.

Technical limits are 5 MiB per original, 16 million decoded pixels, one frame/page, two simultaneous decodes per backend process and five seconds per image operation. Additional decode work returns `503 MEDIA_BUSY` for explicit retry. Sharp 0.35.5 checks actual decoder format against declared type and fully decodes the image; invalid/truncated/animated/oversized images, SVG/HTML/PDF/GIF, compressed bodies and unknown types return `400 INVALID_REQUEST` without decoder diagnostics. Proxy limits must allow the bounded binary request; aggregate quota/deployment hardening remains #65/#67.

A separate WebP preview is auto-oriented, fits within 2400×2400 without enlargement and omits original EXIF/XMP. Only this derived raster can be public. Exact originals, verified MIME, SHA-256, creator and timestamp remain private and immutable, preserving evidence without lossy replacement. Original/preview each have a 5 MiB DB bound (at most 10 MiB binary data per object). Database capacity and backup/restore verification are launch requirements (#67). See [Sharp input limits](https://sharp.pixelplumbing.com/api-constructor/) and [output metadata defaults](https://sharp.pixelplumbing.com/api-output/).

## Routes and permissions

Every `/api/admin/media` route requires a currently active Admin/Owner session and private no-store caching. Unsafe methods require CSRF; command bodies require JSON except binary upload. Transactions recheck current actor/session after acquiring product/user locks. Decoding happens before opening DB transactions.

| Route                                | Behavior                                                                                                                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/api/admin/media`               | Admin/Owner; latest 100 objects, newest first, safe metadata only, including archived objects                                                                              |
| GET `/api/admin/media/:id/content`   | Admin/Owner; exact original, including archived evidence; fixed attachment filename, verified MIME, nosniff, CSP sandbox, private no-store                                 |
| POST `/api/admin/media/:id/publish`  | Owner; `{version,approved:true,alt,replaces_id?}`; only PRODUCT; trimmed nonempty alt ≤300 characters; explicit approval covers authentic product photo/publication rights |
| POST `/api/admin/media/:id/withdraw` | Owner; `{version}`; removes current public visibility, retains history                                                                                                     |
| POST `/api/admin/media/:id/archive`  | Owner; `{version}`; terminal soft removal/withdrawal, preserving private access and every reference                                                                        |
| GET `/api/media/:id`                 | Public; derived WebP only for approved, nonarchived PRODUCT while product descriptive content is published; otherwise generic 404                                          |

`version` must be a positive integer below 2147483647. Invalid UUID/unknown field/body returns 400, stale version `409 MEDIA_VERSION_CONFLICT`, ineligible/repeated state `409 INVALID_STATUS_TRANSITION`. EVIDENCE publication is forbidden even for Owner. Published state requires a composite FK to an immutable approval for the same object. Scope/original/creator/identity cannot change or be deleted. Public URLs use no-store and recheck visibility every request; previously downloaded copies cannot be recalled.

`replaces_id` atomically withdraws a currently published PRODUCT, publishes the new object and audits both. Validation, authorization, version or audit failure rolls everything back. Changing an image/alt requires withdrawal and new approval or upload/replacement; old originals and approval rows remain. Product GET exposes only `{url,alt,width,height}` for approved photos in stable upload order. Owner upload/alt/replacement/archive UI is implemented by #26 (see OWNER_EDITOR.md). Custom primary/order controls remain an unimplemented DESIGN proposal.

## Evidence, retention and rollout

EVIDENCE stays private regardless of UUID knowledge, query parameters or product publication; it cannot be relabeled PRODUCT. [Unit photo attachments #51](INVENTORY_UI.md) now reference private EVIDENCE with actor/reason, immutable history and a versioned audited command. Future #54/#61 and other domain attachment services must also validate record permissions and reference appropriate EVIDENCE UUIDs using FKs, never copy public URLs. Their remaining domain workflows are not implemented here. Tests use a synthetic future-domain FK to prove preservation through replacement/archive.

No destructive HTTP delete or automatic purge exists. Archive retains exact originals, digest, append-only approvals and redacted actor/action/object audit. Legal retention/deletion periods remain #12/#65 decisions; no arbitrary TTL is invented. Runtime roles must not own schema/disable triggers; operator access and backups remain private (#67).

Apply additive migration `202611040005_media.sql` before deploying the new backend. Development predev migrates automatically; production uses explicit `npm run db:migrate:release --workspace be`. Startup requires media schema and performs no DDL. Down requires empty storage and untouched foundation; populated installations require forward repair.

`npm run test:db --workspace be` includes real HTTP/PostgreSQL tests for supported formats, MIME spoofing, unsafe/truncated/animated/pixel/byte limits, role/CSRF denial, approval/alt, metadata stripping, original retention, concurrency, replacement/archive/FK preservation, DB immutability, stale authority/revocation and audit-failure rollback. Existing tests replay empty down/up and refuse populated rollback. Backend release smoke verifies production-only native dependency installation and compiled startup.
