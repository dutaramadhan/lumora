# Operational expenses (#61)

Admin and Owner can record actual expenses via POST `/api/admin/expenses`.
Send JSON with `category`, `amount`, `spent_at`, and optional `description`
and `evidence_id`. Categories are MAINTENANCE, REPAIR, CLEANING, TRANSPORT,
DECORATION, MARKETING and OTHER. Amount is a positive canonical integer rupiah
string in the PostgreSQL bigint range. Actual time is a UTC timestamp and may
not be in the future. Description is at most 2500 characters. Evidence uses
the unarchived private upload from the Admin media API.

The endpoint requires CSRF and a UUID `Idempotency-Key`. It returns 201 and
the recorded expense, including actor and recording time. An identical retry
by the same authorized actor returns the original record. Reusing the key
with a different normalized payload returns 409. Creation and the redacted
`EXPENSE_RECORDED` audit row commit together. The actor comes from the session.
This slice exposes append-only creation and reads. Correction and deletion
would need a defined history-preserving workflow.

GET `/api/admin/expenses` returns `{items,next_cursor}` with up to 25 entries,
ordered by actual expense time and ID descending. Optional filters are
`category` and paired `start/end` dates using `[start,end)` in Asia/Jakarta.
The cursor binds to those filters. Authorization is checked again inside the
database transaction and responses are private/no-store.

Apply migration `202611140001_expenses.sql` before backend restart. A populated
database requires forward repair. Tests run in `npm run test:db --workspace be`.
The #62 workspace is at `/admin/expenses`. It shows audited entries with
the recorded nominal amount, actual WIB time, actor ID and optional private
proof. Date filters include the selected last day. After confirmation,
an interrupted response can be retried with its original payload and key.
Report aggregation is #63.
