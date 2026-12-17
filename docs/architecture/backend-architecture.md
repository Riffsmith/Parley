# backend architecture

Separate app construction from listening so tests can use inject. Routes validate and authenticate, services enforce membership and coordinate writes, and repositories run scoped SQL. Redact cookie headers, database URLs and passwords from logs. Validate environment at startup.

S1 modules in `apps/api/src/`:

- `config.ts` validates `API_HOST`, `API_PORT`, `DATABASE_URL` and `APP_ORIGIN`, and derives cookie security from the origin protocol.
- `db/schema.ts`, `db/client.ts`, `db/migrate.ts` own the Drizzle schema, pool lifecycle (`close()` on shutdown), and explicit migration execution.
- `auth/validation.ts` validates auth request bodies; `auth/password.ts` implements salted scrypt hashing and verification; `auth/tokens.ts` generates tokens and SHA-256 hashes.
- `auth/service.ts` owns user registration, credential verification, session creation/lookup/deletion and session expiry.
- `auth/cookies.ts` owns session cookie attributes; `auth/guards.ts` exports the exact-origin/JSON guard and reusable `createRequireAuth`; `auth/rate-limit.ts` limits auth endpoints.
- `auth/routes.ts` registers `/api/auth/*`; `app.ts` builds Fastify with cookie parsing, sanitized error/not-found handlers and the public health route; `server.ts` loads validated config, listens and closes the HTTP server and pool on SIGINT/SIGTERM.
- `errors.ts` defines the `{error:{code,message,fieldErrors?}}` envelope.

S2A modules in `apps/api/src/`:

- `access/resource-access.ts` exports reusable `findWorkspaceAccess` and `findDiagramAccess` helpers. Workspace access joins `workspace_memberships` and derives `owner | member` from `workspaces.owner_id`; diagram access joins through membership in the diagram's actual parent workspace and optionally rejects mismatched expected workspace identifiers. Nonexistent and unauthorised records both return null so routes hide existence. `access/errors.ts` holds domain errors (`WorkspaceNotFoundError`, `DiagramNotFoundError`, `ForbiddenWorkspaceActionError`).
- `workspaces/validation.ts` owns runtime validation for workspace names, normalized member emails (reusing the S1 email rule) and UUID route identifiers. `workspaces/service.ts` owns atomic workspace creation, accessible listing/retrieval, member listing and owner-only membership addition with database-unique conflict mapping. `workspaces/routes.ts` registers authenticated `/api/workspaces*` routes and maps errors to the sanitized envelope.
- `diagrams/document.ts` defines schema version 1 and creates the valid empty document (`version` starts at 1). `diagrams/validation.ts` validates diagram names. `diagrams/service.ts` enforces parent-workspace authorization before listing, creating or retrieving diagrams. `diagrams/routes.ts` registers `/api/workspaces/:id/diagrams*` and `/api/diagrams/:id` routes.
- `app.ts` registers both new route modules alongside auth and the public health route; the global origin/JSON guard and sanitized error/not-found handlers remain unchanged. `createRequireAuth` is reused as a `preHandler` on every new route; resource authorization runs separately in the service/access layer.

S3A modules in `apps/api/src/`:

- `diagrams/validation.ts` adds strict runtime validation for the save request and v1 document: required fields, supported types/shapes, finite in-range positions, counts, labels, IDs and color tokens, globally unique element IDs, existing edge endpoints, and rejection of unknown keys. It mirrors the shared `diagramLimits` bounds locally.
- `diagrams/service.ts` adds `saveDiagramDocument`. It reuses `findDiagramAccess` with the expected parent workspace, then in one transaction locks the diagram row with `SELECT ... FOR UPDATE`, re-checks the parent, compares the expected document version, persists the canonical next-version document and refreshed timestamp, and returns the committed detail. `diagrams/errors.ts` adds `DiagramVersionConflictError`.
- `diagrams/routes.ts` registers the authenticated same-origin `PUT /api/workspaces/:workspaceId/diagrams/:diagramId` route with a route-specific 4 MiB body limit and maps invalid input, non-disclosing not-found and version conflict responses. `app.ts` maps Fastify's body-too-large error to `413 PAYLOAD_TOO_LARGE` before the generic 500 path; every other route keeps the global 1 MiB default.
- This service is the single authoritative write path for diagram JSONB. S5 must reuse it (or its validation/locked-write internals) and must not write diagram documents directly.

Future protected routes pass `{ preHandler: createRequireAuth(database, config) }` and read the authenticated user from `request.authUser`. Services reuse the access helpers rather than re-implementing membership checks; later mutation services should remain the single path for HTTP and socket writes.

S5A adds `diagrams/operations.ts` (pure seven-operation graph application) and extends `diagrams/service.ts` with `applyDiagramOperation`, which locks the diagram row, validates and persists the resulting document, and writes the receipt in the same transaction. `db/schema.ts` and migration `0002_diagram_operation_receipts.sql` add the composite-key receipt table.

S5B realtime modules in `apps/api/src/`:

- `realtime/protocol.ts` parses bounded client frames into join/leave/operation messages, rejects malformed shapes and mirrors the shared frame limit. `realtime/rooms.ts` owns the per-diagram serial queue and in-memory room membership with empty-room cleanup. `realtime/routes.ts` registers `/ws`, checks exact origin and the session cookie before upgrade, rechecks the live session on join and every operation, authorizes the exact workspace/diagram pair, and maps S5A domain errors to sanitized socket errors. `@fastify/websocket` (with `ws`) is the only new server dependency.
- `app.ts` registers `@fastify/websocket` with the 64 KiB `maxPayload` before the realtime route, decorates the app with the `DiagramRoomHub` for lifecycle tests, mounts the realtime route in its own plugin scope so the upgrade handler is active, and closes the hub on app close. The HTTP API and PUT contract are unchanged.

S8A comment modules in `apps/api/src/`:

- `http.ts` holds the small route helpers shared by the diagram and comment route modules (`requestUser`, `uuidParam`, `invalidParams`); the diagram routes now import them unchanged in behavior.
- `comments/validation.ts` validates create-thread and reply bodies against the mirrored shared `commentLimits` (200 threads per diagram, 200 replies per thread, 1–2000 character trimmed messages, 128-character anchor ids) with a null-prototype field-error map and a drift-guard unit test. `comments/errors.ts` adds `CommentNotFoundError`, `CommentAnchorNotFoundError` and `CommentLimitError`.
- `comments/service.ts` enforces diagram access through `findDiagramAccess` and performs every comment write inside the exported `withLockedDiagram` transaction from `diagrams/service.ts`: the anchor is validated against the locked current graph (so competing deletes serialize), bounds are counted under the lock, and only comment rows are committed — the document, version, receipts and broadcasts are untouched. Thread/reply authorship comes from the authenticated session, timestamps from the database. `comments/routes.ts` registers the four nested `/threads` routes and maps errors to the sanitized envelope (`"Diagram not found."` for access failures, `"Thread not found."` for unknown or foreign threads, 400 with `fieldErrors` for invalid input, bounds or absent anchors).
- `db/schema.ts` and migration `0003_awesome_mole_man.sql` add `diagram_threads` and `diagram_thread_replies` with anchor-kind/id/label snapshot columns, restrictive author FKs, cascade from diagrams/threads and list indexes.

S9A revision modules in `apps/api/src/`:

- `revisions/validation.ts` validates create-revision bodies against the mirrored shared `revisionLimits` (1–120 character trimmed names, 200 revisions per diagram) with a null-prototype field-error map and a drift-guard unit test. The request shape is `{name}` only: the captured document, its version, the author and the timestamp are all server-derived. `revisions/errors.ts` adds `RevisionNotFoundError` and `RevisionLimitError`.
- `revisions/service.ts` enforces diagram access through `findDiagramAccess` and captures every revision inside the shared `withLockedDiagram` transaction: the document and its version are read from the single locked diagram row (so the pair can never mix commits), the per-diagram bound is counted under the lock, and only the revision row is committed — the diagram row, receipts and broadcasts are untouched. `listDiagramRevisions` selects metadata only (never the JSONB) ordered oldest first with the id tiebreak; `getDiagramRevision` scopes the lookup by `(id, diagram_id)` so a foreign revision is the same sanitized miss as an unknown one.
- `revisions/routes.ts` registers the three nested `/revisions` routes and maps errors to the sanitized envelope (`"Diagram not found."` for access failures including outsiders naming a real revision id, `"Revision not found."` for unknown or foreign revisions seen by a caller with diagram access, 400 with `fieldErrors` for invalid names, bounds or malformed UUIDs). There is no rename, edit, delete, restore, branch or comparison route.
- `db/schema.ts` and migration `0004_long_stature.sql` add `diagram_revisions` with the version/document snapshot columns, restrictive author FK, cascade from diagrams, name/version/document checks and the list index.
