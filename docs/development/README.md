# Development documentation

Implementation notes, technical decisions and review artifacts created during
development live here. Their approval/status remains as documented in each file;
relocation does not change a business rule or approve a proposal.

The original sources remain at `docs/`: [PRD](../PRD.md), [design](../DESIGN.md),
[architecture](../ARCHITECTURE.md), [database](../DATABASE.md), [API](../API.md)
and the [source PDF](../PRD_Platform_Sewa_Standing_Rotary_MVP.pdf). PRD remains the
business source of truth. Keep implementation-specific explanations here and
update original source contracts when the architecture/schema/API changes.

| Area                       | Guides                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity and access        | [Admin session](ADMIN_SESSION.md), [booking access](BOOKING_ACCESS.md)                                                                                                                                                                                                                                                                                                                                                                        |
| Catalog and configuration  | [public catalog](PUBLIC_CATALOG.md), [business configuration](BUSINESS_CONFIG.md), [media](MEDIA.md), [Owner editor](OWNER_EDITOR.md)                                                                                                                                                                                                                                                                                                         |
| Inventory and reservations | [allocation](ALLOCATION.md), [availability](AVAILABILITY.md), [inventory commands](INVENTORY.md), [inventory UI and private photos](INVENTORY_UI.md), [contention tests](INVENTORY_CONTENTION.md), [reservation persistence](RESERVATION_PERSISTENCE.md), [checkout](CHECKOUT.md), [Admin reservation commands](ADMIN_RESERVATIONS.md), [operational queries](OPERATIONAL_QUERIES.md), [Admin reservation UI](ADMIN_RESERVATION_UI.md)        |
| Customer screens           | [availability](CUSTOMER_AVAILABILITY.md), [checkout](CUSTOMER_CHECKOUT.md), [booking](CUSTOMER_BOOKING.md), [payments](CUSTOMER_PAYMENTS.md), [local sandbox](LOCAL_SANDBOX.md)                                                                                                                                                                                                                                                               |
| Payments                   | [persistence](PAYMENT_PERSISTENCE.md), [Snap initiation](MIDTRANS_SNAP.md), [verified notifications](MIDTRANS_NOTIFICATIONS.md), [reconciliation](PAYMENT_RECONCILIATION.md), [final balances](FINAL_PAYMENTS.md), [manual receipts/refunds](MANUAL_FINANCE.md), [deposit and damage finance](DEPOSITS.md), [review resolution](PAYMENT_REVIEW.md), [Admin payment workspace](ADMIN_PAYMENTS.md), [payment acceptance](PAYMENT_ACCEPTANCE.md) |
| UI and styling             | [styling conventions](STYLING.md), [primitives](UI_PRIMITIVES.md), [UI polish](UI_POLISH.md), [package/availability plan](PACKAGE_AVAILABILITY_PLAN.md)                                                                                                                                                                                                                                                                                       |
| Decisions and proposals    | [MVP contracts](decisions/0018-mvp-contracts.md), [UI proposal #87](proposals/0087/README.md)                                                                                                                                                                                                                                                                                                                                                 |

New development guides belong here; decision records under `decisions/` and
proposal artifacts under `proposals/`. Keep screenshots/assets with their proposal
and repair relative links when adding/moving documents. Feature acceptance evidence
stays in the relevant guide and issue/PR.
