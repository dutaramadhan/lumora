# Versioned business configuration and quotes (#25)

Express owns commercial configuration, validation and quote calculation. No production price, region, deposit, terms or scheduling policy is seeded. The sole initial state is version 1 with null draft/published pointers. DP defaults to the PRD's 50% only; an explicitly configured integer percentage 1–100 can be approved by Owner. Nothing in this issue approves real business values or closes owner decision #12.

## Owner workflow and contract

All `/api/admin/settings` routes require active Owner authentication. Unsafe methods additionally require the existing exact Origin/Referer, CSRF header and JSON body (16 KiB limit). Admin receives 403 regardless of frontend visibility. Transactions lock Product first, then the current user, and check session revocation/expiry in a fresh statement after obtaining that user lock.

| Method/path                         | Body / result                                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET `/api/admin/settings`           | `{version,draft,published,draft_missing,readiness}`; revision is `{id,...configuration}` or null                                                 |
| PATCH `/api/admin/settings`         | `{version,configuration}`; complete replacement of draft configuration, appending a new sealed revision; returns `{version,draft,draft_missing}` |
| POST `/api/admin/settings/approve`  | `{version,revision_id,approved:true}`; current draft only; returns incremented version, published revision and readiness                         |
| POST `/api/admin/settings/withdraw` | `{version}`; clears active policy but retains revisions/approvals                                                                                |
| POST `/api/admin/settings/preview`  | `{revision_id,quote}`; quote from the current approved revision; synthetic use is explicitly flagged                                             |

`version` is a positive integer below 2147483647; stale version/revision returns `409 CONFIGURATION_VERSION_CONFLICT`, incomplete approval `409 CONFIGURATION_INCOMPLETE`, repeated/invalid state `409 INVALID_STATUS_TRANSITION`. Unknown fields/invalid scalar types return `400 INVALID_REQUEST`. Responses use the standard envelope and private no-store cache policy. Every settings mutation has atomic redacted actor/action/revision audit; a failed audit rolls back the entire command.

Configuration fields:

- `purpose`: explicit `SYNTHETIC` or `PRODUCTION`, immutable for that revision. Synthetic policies never supply public prices/terms or commercial readiness, even on a development server. A real policy requires a new explicitly PRODUCTION revision and approval.
- `min_days`, `max_days`: integer calendar days 1–366 or null for an incomplete draft. This range is a bounded configuration input limit, not a seeded rental duration. Min must not exceed max.
- `rates`: ordered, unique `{days,amount}` records (at most 366). `amount` is the **total rental price per unit for that exact duration**, a positive canonical integer-rupiah string. This remains a legacy API field. Settings sends an empty array in new revisions (#162), and policy approval no longer requires base rates. Package-based quotes use the selected package’s approved exact-duration rates. Legacy quotes can use a base rate explicitly present on the current approved revision, and fail closed if it is absent.
- `deposit_per_unit`: nonnegative canonical integer-rupiah string, or null in an incomplete draft; multiplied by unit quantity. This is an expected refundable deposit, never a collected liability or rental receipt.
- `dp_percent`: optional integer 1–100, normalized to 50 if omitted. The selected value is part of the immutable approved policy.
- `pickup_enabled`: explicit boolean. `regions`: at most 50 unique `{code,label,fee}` entries; code matches `[a-z0-9][a-z0-9-]{0,39}`, trimmed label 1–100 characters, fee nonnegative integer rupiah. Fee is the total delivery charge per order for that exact selected region, not per unit/day. Empty regions explicitly mean delivery unavailable; at least pickup or one delivery region is required for approval.
- `terms`: exact keys `rental`, `deposit`, `cancellation`, `privacy`, each trimmed string up to 2500 characters or null for incomplete drafts. All must be nonempty before approval. Actual operational rules/contact/legal review still require the owning #12/#27/booking issues; arbitrary terms text is never parsed into scheduling permission.

Money accepts canonical decimal strings only (`0` or positive digits without leading zeros, up to PostgreSQL BIGINT max 9223372036854775807). Actual monetary rates/fees/deposits/adjustments are stored in BIGINT columns, not floats or JSON numeric values. Rental rates cannot be zero. Text rejects NUL/malformed Unicode. Draft completeness codes identify absent duration, deposit, terms, or fulfillment. No default region, price or empty-policy approval exists.

## Quotes and snapshots

`POST /api/products/:slug/quote` accepts JSON:

```json
{
  "rental_start": "2028-02-28",
  "rental_end": "2028-03-01",
  "quantity": 2,
  "fulfillment": { "method": "DELIVERY", "region": "owner-defined-region" },
  "payment_choice": "DP"
}
```

Dates above illustrate syntax only. PICKUP omits region; payment choice is DP or FULL; quantity is a positive integer. Dates must be real `YYYY-MM-DD` local calendar dates, with end after start and duration within the approved range. Calendar-day subtraction uses UTC midnight solely for date arithmetic; it does not turn these dates into actual handoff instants. Fulfillment/region and duration must have explicit approved configuration. Invalid dates give `400 INVALID_RENTAL_PERIOD`, unknown delivery region `400 DELIVERY_REGION_NOT_SUPPORTED`. Missing/unapproved/synthetic commercial policy gives `503 BUSINESS_CONFIGURATION_REQUIRED`; unknown/unpublished product gives 404. Response is no-store and no inventory is held or promised.

Response data is `{snapshot,readiness}`. Snapshot fields include `schema_version:1`, immutable `configuration_version` and `terms_version` UUIDs (same approved revision), currency IDR, dates/duration/quantity/fulfillment/payment choice, and canonical strings for `rental_subtotal`, `delivery_fee`, `adjustment`, `rental_total`, `dp_due`, `initial_payment`, `remaining_after_initial_payment`, `deposit_expected`; `dp_percent` remains a JSON integer.

Calculation: exact-duration unit rate × quantity → subtotal; add per-order delivery and any authorized signed adjustment → positive rental total. DP is `ceil(total × dp_percent / 100)` using BigInt, including values beyond JavaScript's safe integer range. Initial payment is DP or full rental total; remaining is total minus that initial amount. Deposit is computed separately and never included in rental total/DP/remaining. Derived persisted components must fit BIGINT; overflow and nonpositive rental totals are rejected, never rounded/clamped. Remaining is a quote estimate **after the selected initial payment**, not a stored live outstanding balance; actual verified receipts/refunds determine the later ledger balance.

Public callers cannot supply price/deposit/adjustment/terms authority. Owner preview can additionally supply `adjustment` (canonical signed integer string, no `-0`) and a trimmed reason 1–500 characters for a nonzero adjustment. This writes an immutable `quote_adjustment_authorizations` record with exact snapshot/amount, revision, reason, actor/time and atomic audit, returning its UUID privately. A zero adjustment has no authorization record/reason. It creates no payment, booking, discount policy or public redemption token; future manual booking must independently authorize/recompute/check the exact context. Synthetic authorizations must never enable production charges.

`GET /api/products/:slug` exposes only approved PRODUCTION rates, deposit terms, region fees and legal terms, with their version UUID. Draft edits do not change current public data until explicit approval; withdrawal immediately removes the active policy. Revisions, rate/region rows and approvals cannot be edited/deleted. Child rates/regions can only be inserted while a new revision is unsealed; sealing happens before it becomes a draft, and approvals require a sealed revision. This keeps a published version immutable even after it is no longer current.

## Readiness and future checkout integration

`readiness`/catalog `configuration_readiness` contains `commercial_ready`, `checkout_ready:false` and `blocking_reasons`. Only a complete, explicitly approved PRODUCTION revision can make commercial readiness true. Without it, `APPROVED_PRODUCTION_CONFIGURATION_REQUIRED` blocks public quotes. `BOOKING_PAYMENT_AND_OPERATIONAL_GATES_REQUIRED` remains for checkout even after pricing approval; catalog `is_bookable` remains false and no checkout route is implemented by #25. Health readiness still measures DB/HTTP availability, not business readiness.

No client quote is authoritative at checkout. #28/#32 must lock Product using the shared protocol, reload the approved version, validate accepted terms/version, recalculate against the same locked policy and persist the immutable agreement snapshot plus version FK before charging. Settings edits cannot rewrite an existing snapshot/version. Actual reservation/ledger tables and live outstanding calculations remain their owning issues; tests here use a clearly synthetic future booking FK plus saved JSON snapshot to verify retention through price edits. Operational hours, buffers, end-day reuse, lead time, outage/cancellation/late-return rules and launch sign-off still need #12 and their implementing services; pricing approval cannot bypass them.

## Schema, rollout and verification

Additive `202611040006_business_config.sql` adds current state, sealed revisions, BIGINT rate/region rows, immutable approvals and private adjustment authorizations. It seeds no commercial data. Apply before new backend rollout: development predev migrates automatically; production explicitly runs `npm run db:migrate:release --workspace be`. Startup requires this schema, performs no DDL, and code rollback never automatically rolls back data. Down requires an untouched foundation; otherwise use forward repair.

Tests run with `npm run check`, `npm run test:db --workspace be`, and `npm run smoke --workspace be` using isolated PostgreSQL. They cover Owner/CSRF/approval/version gates, synthetic/public isolation, missing configuration, exact DP/full/quantity/delivery/deposit/adjustment arithmetic, dates/regions, BIGINT round-trip and overflow, immutable saved snapshots, insertion/sealing guards, concurrent commands, stale authority/revocation and audit-failure rollback. Migration replay/down-up and production-only release/no-DDL startup remain verified. No allocation/payment provider behavior is introduced.
