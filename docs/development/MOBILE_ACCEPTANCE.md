# Mobile and accessibility verification (#66)

Run `npm run smoke --workspace fe` from the repository root. The suite builds
the production frontend, runs Chromium journeys against synthetic API fixtures,
and checks the development HTTP shell separately. On Windows an installed Edge
channel can be selected with `PLAYWRIGHT_CHANNEL=msedge`.

| Coverage                                                   | Browser evidence                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 375, 390, 430, 768, 1024 and 1440 px at CSS viewport scale | Public catalog, availability, checkout, booking, final payment, and Admin navigation, calendar, inventory, fulfillment, returns, customers, expenses and reports check horizontal fit.                                                                             |
| Checkout errors                                            | Inventory conflict and changed-terms messages are exposed via a live status region. The browser scrolls to each message and checks that another element does not cover its visible center at every release width.                                                  |
| Keyboard and assistive semantics                           | Shared primitives verify focus, dialog Escape/restoration, contrast samples, labels and reduced motion. Catalog checks gallery alternatives. Calendar exercises the named agenda with keyboard activation and inspects its accessible region and reservation link. |
| Checkout and payments                                      | Offline fixtures exercise opening the configured Snap target by keyboard, provider callback parameters, authoritative refresh, interrupted requests, retry, expiry, and unresolved payment review.                                                                 |
| Operational screens                                        | Journeys cover session privacy, partial returns, verified proof, exact nominal values, form rejections, and empty or recoverable results.                                                                                                                          |

The browser checks measure viewport layout and selected accessibility
semantics. Physical devices and a screen reader still need manual review at
launch. The Snap popup is intercepted in CI. Prior live provider evidence and
the repeat procedure are in [Payment acceptance](PAYMENT_ACCEPTANCE.md).

The approved-content UI path is exercised with synthetic product, image and
policy data. Production content and commercial policy remain subject to #12.
Record physical-device, screen-reader and approved production-content results
in #68 before sign-off.
