# Per-unit returns, inspection and repair (#54)

Admin and Owner use protected Express routes. The return list shows how many
assigned units have come back and how many have cleared inspection. Detail
includes per-unit actual timestamps, receipt, inspection, private evidence IDs,
damage estimate, final assessment and repair closure where recorded.

| Route                                      | Input                                                                                                                                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/api/admin/returns`                   | `page` defaults to 1, `page_size` to 20 (max 100).                                                                                       |
| GET `/api/admin/reservations/:id/returns`  | No query parameters. Returns `{reservation,units,physical_readiness}`.                                                                   |
| POST `…/returns/:assignment/receive`       | `{version,evidence_id,reason,receiver,occurred_at}`                                                                                      |
| POST `…/returns/:assignment/inspect`       | `{version,evidence_id,notes,condition,occurred_at,damage?}`. Require `damage:{description,estimated_cost}` for MINOR_DAMAGE and DAMAGED. |
| POST `…/returns/:assignment/review-damage` | `{version,evidence_id,reason,final_cost,confirmed_assessment:true}`                                                                      |
| POST `…/returns/:assignment/close-repair`  | `{version,evidence_id,reason,occurred_at,confirmed_serviceable:true}`                                                                    |

`:assignment` is the reservation-unit UUID. Mutations require JSON, CSRF and a
UUID `Idempotency-Key`. A matching retry returns the original receipt, including
its reservation version and status. A changed body or assignment with the same
key returns `IDEMPOTENCY_KEY_REUSED`. Use the current detail after a version
conflict. Timestamps are UTC with up to six fractional digits. Actual receipt
follows handover, inspection follows receipt, and repair clearance follows
inspection. New evidence must be private, eligible and unarchived.

POST `/api/admin/reservations/:id/returns/complete` accepts
`{version,confirmed_complete:true}`. Admin or Owner can complete a RETURNED
reservation after the backend verifies an inspection for every returned unit.
The audited command increments the reservation version and uses the same retry
contract. It returns a COMPLETED reservation with `reservation_unit_id:null`.
Physical repair, rental payment and deposit settlement may continue separately.

Receipt changes only its own unit to RETURNED_PENDING_INSPECTION. The last
receipt changes the reservation to RETURNED. A GOOD inspection clears that unit.
Both damage classifications require an explicit, evidenced repair closure before
physical clearance. Existing activation and maintenance settings still apply.
Review and repair are recorded independently. The estimated and explicitly
confirmed final costs are integer rupiah strings. Settlement requires the sum
of finalized amounts for new damage records and still uses the existing deposit
ledger, inspection gate and explicit financial confirmations. No tariff is
inferred from condition. #12 tracks outstanding commercial and scheduling
decisions, #56 owns the operator UI, and #58 covers end-to-end lifecycle.

Every operation rechecks session, version and unit state under the same
Product-first lock as allocation. Early clearance preserves contracted dates.
Delayed clearance is included in availability calculations alongside the
original rental end, with the already-configured turnaround buffer. Missing
production scheduling approval still blocks availability decisions. Later
handover rechecks the actual UTC clearance time against its own actual time.

Apply `202611130001_unit_returns.sql` before restarting the backend. The additive
migration uses the existing immutable inspection facts and adds receipt, damage,
review, closure and replay tables. Populated return history requires forward
repair. Run `npm run test:db --workspace be` with a disposable PostgreSQL cluster.
