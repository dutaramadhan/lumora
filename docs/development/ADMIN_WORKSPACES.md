# Admin UX audit and implementation (#164)

The existing shell, role-aware navigation and dashboard priorities from #160
are the starting point. Each record workspace requests server data when opened.
The compact record layout groups the information needed to pick a record and
keeps secondary information and commands in the relevant detail.

| Workspace           | Primary task and useful default                        | Simplification and protected constraints                                                                                                                           |
| ------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Dashboard           | Find outstanding work and today's schedule             | Keep the four supported metrics and separated finance summary. No inferred operational totals.                                                                     |
| Products            | Maintain public content, photos and packages           | Keep direct category links and distinct publication steps. Package tariffs and contents belong to packages.                                                        |
| Reservations        | Find a booking or create one                           | Show booking, customer, dates, units, status and balance together. Show payment/date/unit filters on demand. Keep stock, quote, consent and owner approval checks. |
| Calendar            | Scan bookings and maintenance by unit                  | Load the current month by default and keep month, unit and view controls together. Calendar events describe schedules.                                             |
| Inventory           | Check condition and open a unit                        | Use a compact table. Unit activation and inspection history belong to the detail view. List timestamps indicate updates.                                           |
| Customers           | Find a customer or booking history                     | Load the first page automatically. Use one search with debounced names, exact WhatsApp on submit, and focused profile details.                                     |
| Payments            | Find a transaction or record a receipt                 | Keep the ledger prominent and open manual balance lookup on demand. Payment review and refunds retain their own permissions and records.                           |
| Delivery and pickup | Open the next scheduled task                           | Today and upcoming ranges remain direct actions. Advanced dates and statuses are secondary. Use agreed schedule, method and reservation state.                     |
| Returns             | Locate pending return or inspection                    | Show physical progress and agreement dates as separate fields. Preserve the per-unit inspection, damage and deposit actions in detail.                             |
| Expenses            | Review actual expenses or record a new one             | Lead with the dated expense list and primary create action. Keep evidence, amount and audit fields.                                                                |
| Reports             | Read cash summary and outstanding balances             | Keep exact cash and liability values separate, with per-booking breakdowns on demand.                                                                              |
| Settings            | Edit a policy category and publish a reviewed revision | Jump directly to each group. Settings keep cross-field validation and explicit approval. Package rates are managed in Products.                                    |
| User access         | Find a user and change access                          | Use consistent record layout while retaining Owner authorization, active-state rules and focus return from editing.                                                |

The compact table adapts to labeled records on narrow viewports. Pagination
stays bound to the original server requests. Exact booking and WhatsApp search
are submitted explicitly so unfinished identifiers do not trigger requests.
Local status filters are labeled as page-scoped and leave server pagination
available for the other records.

The admin sidebar uses outline icons alongside the existing route labels and
retains the brown and cream palette. Reservation search stays visible beside
Filter and refresh. Filter opens the existing status, date, WhatsApp and unit
fields. Icon-only refresh buttons retain accessible names and any confirmation
required to discard unsaved work.

Delivery, expenses and payments use compact filter disclosures. The calendar
uses one shared day header and a pinned unit column. A newly added unit opens
its condition form immediately and remains inactive until explicitly activated.
Maintenance accepts just a start date for a one-day block. Inventory approval,
audit reasons and retry protection still apply.
