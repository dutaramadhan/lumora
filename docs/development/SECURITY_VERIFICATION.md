# Security and privacy verification (#65)

The checks below use synthetic identities, disposable databases and test
payment fixtures. They verify repository controls before deployment.

| Control                                                       | Automated evidence                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner and Admin boundaries, CSRF, expiry and login throttling | `auth.integration.test.ts` verifies fresh roles, inactive and expired sessions, Origin/CSRF, generic denials and shared rate limits. `cash-report.integration.test.ts` denies Admin and anonymous access to Owner financial reports.                                                                  |
| Customer isolation                                            | `booking.integration.test.ts` verifies paired lookup, generic failures, isolated sessions and database-backed throttling. `final.integration.test.ts` verifies final-payment scope and authorization after waiting for locks or provider responses.                                                   |
| Private data and caching                                      | Frontend smoke asserts no-store, noindex and no-referrer on admin HTML. Booking, customer, returns and reports browser journeys check that private API data is fetched only after a verified session. The customer directory and reporting API integration tests check no-store on private responses. |
| Upload boundaries                                             | `media.integration.test.ts` checks role enforcement, supported formats, declared type versus decoded content, size bounds, archive behavior and the separation of private proof from published product photos.                                                                                        |
| Financial and operational trails                              | Manual finance, deposit, fulfillment, returns and expense integration suites verify role checks, actual timestamps, audit events, immutable proof or command receipts, and transactional rollback on audit failure where supported.                                                                   |
| Owner settings and access trails                              | Auth, catalog and business configuration integration suites verify version checks, actor authorization and audited decisions. Sealed revisions and approval records hold the domain context. User audit entries record access changes without passwords or tokens.                                    |

Audit fields live across domain records and activity logs. Activity entries
retain actor, time, action and object. Command or proof records retain the
reason, evidence and actual event time where the operation calls for them.
Login and session events do not require operator-entered reasons or proof.

The application emits bounded event names and redacted error responses.
Deployment must separately verify reverse proxy, CDN and provider log handling.
Keep cookies, authorization headers, request bodies and private query strings
out of access logs. Check deployed cache behavior for both HTML and API routes,
including denied responses. Record that evidence in #67/#68 and block launch
on unresolved critical findings. Local tests cannot establish deployed
logging, routing or provider configuration.
