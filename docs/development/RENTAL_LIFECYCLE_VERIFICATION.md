# Rental lifecycle verification (#58)

Run `npm run test:db --workspace be` with a disposable PostgreSQL cluster.
The AC-09 scenario in `be/test/fulfillment.integration.test.ts` uses the real
Express routes, shared allocator, PostgreSQL, and a synthetic same-day
handover window. The frontend returns and fulfillment browser journeys run
with `npm run smoke --workspace fe`.

| Scenario                                                                                               | Expected result                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Verified DP but no actual deposit                                                                      | Handover rejected and zero handover movements.                                                                                                   |
| Previously handed-over unit still out, awaiting inspection, or cleared after the claimed handover time | Handover rejected even outside the previous booking's scheduled dates.                                                                           |
| One assigned unit damaged or inactive                                                                  | The complete two-unit handover fails.                                                                                                            |
| First unit received and inspected GOOD                                                                 | Reservation stays ON_RENT. The allocator can use only the cleared unit for the next eligible period. Settlement waits for the second inspection. |
| Second unit received and inspected DAMAGED                                                             | Reservation is RETURNED. The second unit remains blocked through financial review and settlement.                                                |
| Deposit use and refund compete for the same held balance                                               | One request wins. The stale version and a fresh attempt that would overdraw both fail. Exact replay preserves the original receipt.              |
| Final damage exceeds actual deposit and a separate damage receipt pays the remainder                   | Excess and outstanding amounts reconcile. Rental payment totals stay unchanged.                                                                  |
| Repair is closed with private evidence                                                                 | Both units can pass the allocator for the synthetic test period. The repair and damage review remain in history.                                 |

The Owner approved manual completion after all assigned units return and pass
through inspection. The scenario rejects early completion and verifies manual
completion while a damaged unit is still blocked, the deposit is held, and
rental balance remains outstanding. Review, settlement and repair can proceed
after completion. Synthetic fixtures establish no production scheduling or
financial policy.
