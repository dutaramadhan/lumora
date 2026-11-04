# Backend module boundaries

Business modules are added by their own issues: `auth`, `catalog`, `inventory`,
`availability`, `reservations`, `payments`, `operations`, `finance` and `reports`.
Only the foundation `health` module exists now.

Routes/controllers translate HTTP inputs and outputs. Services own business
invariants and use encapsulated repositories for persistence. Add repositories
when a module actually stores data; health has no persistence and needs none.
All authoritative business APIs belong under the Express `/api` router, never
in the Next.js frontend. Inventory writers must share the allocation service
and PostgreSQL locking protocol once implemented.
