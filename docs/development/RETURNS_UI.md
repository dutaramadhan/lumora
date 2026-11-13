# Admin returns and deposit workspace (#56)

Open **Pengembalian** in the Admin sidebar. The list shows the last usage day
and the count of returned and cleared units. Open a booking to review each unit's
handover, receipt, inspection, damage review and repair evidence.

1. Record each unit separately with the actual WIB time and private evidence.
   Inspect it after receipt. If damaged, record the description and estimate.
2. Record the agreed final damage cost for each damaged unit. Close repair
   after an evidenced serviceability check. A unit may be financially assessed
   while its physical clearance remains blocked.
3. Review the expected and actual deposit amounts. The backend inspection gate
   must be satisfied before settlement. Record the agreed assessment with its
   policy reference and evidence. Review the amount applied to damage and any
   manual cash refund that has already occurred.
4. Review any remaining damage balance and record separate cash receipts as
   they occur. Existing financial assessment evidence and references carry
   forward when posting another deposit movement.

Use **Tandai reservasi selesai** after all units have returned and been
inspected. Confirm the transition manually. Repairs, deposit settlement and
outstanding charges remain actionable after the reservation is completed.

Amounts remain integer rupiah strings. The form previews ledger limits using
exact arithmetic. Express rechecks the assessment, actual held amount, time,
inspection state, permission and version. The commands record operator actions
and use no payment provider. The list and detail never assert availability.

The confirmation dialog supports Escape and keyboard focus. If a command's
outcome is uncertain, retry the same request with its original idempotency key.
Refresh after a version conflict. An unfinished draft is kept in memory.
An upload can remain unlinked when a form is abandoned before submission.

See [unit returns](UNIT_RETURNS.md) and [deposit ledger](DEPOSITS.md) for the
Express contracts. Verify with `npm run smoke --workspace fe` and
`npm run test:contracts --workspace fe` against disposable PostgreSQL.
