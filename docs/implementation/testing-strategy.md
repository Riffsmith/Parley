# Deadline-appropriate verification

Test the [requirements](../product/requirements.md), not an arbitrary coverage percentage. S0 creates only skeleton smoke tests. Future tests accompany their separately authorised sessions. Root runnable commands and actual results are in the [README](../../README.md) and [latest report](../handover/latest-session-report.md); do not present pending feature-test commands as operational.

## Boundaries

The owner exclusively operates the browser. No agent may open/control a browser, execute Playwright/Puppeteer/Selenium, install browser binaries, configure browser automation, capture app screenshots or claim visual inspection. No browser infrastructure is part of S0. `tests/e2e/` may hold owner-run manual scenarios and programmatic service-level tests only; its name does not authorise browser automation.

Agents may start servers, call HTTP endpoints, use Fastify injection, run Vitest units/integration tests, connect programmatic WebSocket clients, inspect database records, perform static review and inspect screenshots supplied by the owner.

## Test allocation

| Risk      | Required non-browser evidence                                                                                                                                      | Owner manual acceptance                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Setup     | Health endpoint smoke; package resolution; strict types; lint/format/build; HTTP-served frontend                                                                   | Open placeholder and confirm visible branding                             |
| AUTH      | Registration/credential validation, password hash storage, expiry/logout replay denial, CSRF/origin rejection                                                      | Register/login/logout and clear errors                                    |
| WORK      | Owner/member/outsider matrix on nested resources; copied link cannot grant access                                                                                  | Owner adds existing user; outsider denied                                 |
| DIAG/DATA | Round-trip JSONB, stable IDs, valid endpoints, delete-node edge cleanup; failed transaction not acknowledged                                                       | Create/edit/reload all palette elements and labels                        |
| COLL      | Two independent authenticated programmatic clients; interleaved independent edits; same-property order; duplicate IDs; commit failure; disconnect/reconnect resync | Two independent owner-operated browser contexts/accounts show convergence |
| PRES      | Presence TTL/disconnect cleanup; reconnect identity; no database document writes for cursor movement                                                               | Roster and cursor/selection states visible                                |
| COMM      | Thread/reply/resolution persistence; node and edge anchors; deleted-anchor retention; access denial                                                                | Add/reply/resolve and inspect deleted anchor                              |
| REV       | Snapshot immutability, atomic version capture, read-only access; added/removed/modified comparison and reorder-insensitivity                                       | Save two names, preview and compare                                       |
| DEC       | Required fields, durable reads, same-diagram revision FK/invariant, authorisation                                                                                  | Create/read note linked to revision                                       |
| UI/DEMO   | Static review, sample validation, regression suites and startup checks                                                                                             | Layout/focus/states, complete workflows and rehearsal                     |

Use units for pure document validation and revision comparison. Use API integration tests for authentication/authorisation and transactions; they must exercise real PostgreSQL when storage behaviour matters. Avoid replacing database invariants with mocks. Programmatic WebSocket clients use separate cookies and represent separate sessions, not a shared client cache.

## Database isolation

S1 must provide a dedicated `TEST_DATABASE_URL` pointing at a separate database such as `parley_test`, with test-only credentials. Never infer it from `DATABASE_URL`. The test harness must refuse a missing test URL, the same target as development, or a database name without an explicit test marker. Run committed migrations against the test database before integration tests. Use transactions where connections permit; otherwise use isolated per-suite databases/schemas with explicit cleanup. Parallel tests must not truncate another suite's state. Never drop or reset development data. S0 has no feature schemas, migrations or seed commands.

## Owner verification handoff

For every UI assignment provide: exact startup commands, route, prerequisite accounts/sample data, numbered actions, expected visible result and only relevant screenshots. Request screenshots after implementation, not speculative screenshots of unbuilt screens. Log owner feedback with the task ID. Until confirmed, set the task/session to `IMPLEMENTED_AWAITING_USER_VERIFICATION`; passing automated checks alone never means `ACCEPTED`.

When PostgreSQL or other infrastructure is unavailable, record the exact failure and reproducible command. Do not skip a failing check silently. Re-run relevant tests after fixes; broaden checks only when changes justify it.
