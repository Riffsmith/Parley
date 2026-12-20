# api contracts

Implemented in S1: `GET /api/health`, `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/session` and `POST /api/auth/logout`. Implemented in S2A: `GET/POST /api/workspaces`, `GET /api/workspaces/:id`, `GET/POST /api/workspaces/:id/members`, `GET/POST /api/workspaces/:id/diagrams`, `GET /api/workspaces/:workspaceId/diagrams/:diagramId` and `GET /api/diagrams/:id`. Implemented in S3A: `PUT /api/workspaces/:workspaceId/diagrams/:diagramId`. Implemented in S5B: the authenticated WebSocket endpoint `/ws` (not under `/api/`). Implemented in S8A: the diagram comment-thread routes below. Implemented in S9A: the diagram revision routes below. S9B adds no server revision routes: history, read-only preview and deterministic two-revision comparison are client features built only from the S9A list/detail responses (there is no server diff endpoint). Implemented in S10A: the diagram decision-note list/create routes below. S10B adds no server decision routes: the Decisions panel is client work over the S10A contract.

## Implemented S1 contracts

- `GET /api/health` → `200 {"status":"ok"}`. Public liveness probe; no origin or session requirement.
- `POST /api/auth/register` — body `{email, displayName, password}` → `201 {"user": AuthUser}` and sets the session cookie. Errors: `400 VALIDATION_ERROR` with `fieldErrors` (`email`, `displayName`, `password`); `409 EMAIL_IN_USE`; `429 RATE_LIMITED`. Registration creates the account and establishes a session (auto sign-in).
- `POST /api/auth/login` — body `{email, password}` → `200 {"user": AuthUser}` and sets a fresh session cookie. Errors: `400 VALIDATION_ERROR`; `401 INVALID_CREDENTIALS` with the same generic message for unknown email and wrong password; `429 RATE_LIMITED`.
- `GET /api/auth/session` → `200 {"user": AuthUser}` for a valid, unexpired session; `401 UNAUTHENTICATED` when the cookie is missing, invalid or expired (expired rows are deleted).
- `POST /api/auth/logout` — JSON body `{}` → `204` with an empty body, deletes the session row and clears the cookie. Idempotent without a session. Replaying the old cookie fails all protected requests.

`AuthUser` is `{id: string (UUID), email: string (normalized lowercase), displayName: string, createdAt: string (ISO-8601 UTC)}`. Password hashes and session token hashes never appear in responses.

Errors use `{error:{code,message}}` and optional `fieldErrors` (`Record<string,string>`). Additional implemented codes: `INVALID_REQUEST` (malformed JSON), `INVALID_CONTENT_TYPE` (`400`), `FORBIDDEN_ORIGIN` (`403`), `RATE_LIMITED` (`429`), `NOT_FOUND` (`404`), `FORBIDDEN` (`403`, owner-only action), `USER_NOT_FOUND` (`404`), `ALREADY_MEMBER` (`409`), `PAYLOAD_TOO_LARGE` (`413`, oversized request body), `INTERNAL_ERROR` (`500`, sanitized). Use `400` invalid, `401` no session, `403` forbidden origin/owner action, `404` inaccessible resource, `409` conflicts, `413` oversized body and `500` unexpected failure. Maintain the same envelope for future routes.

## Implemented S2A contracts

All S2A routes are authenticated via the S1 `createRequireAuth` guard; missing/invalid/expired sessions return `401 UNAUTHENTICATED` (`"Sign in to continue."`). Unsafe methods still require exact `APP_ORIGIN` and JSON content type globally. Malformed UUID route identifiers return `400 VALIDATION_ERROR` with `fieldErrors` keyed by the offending parameter (`id`, `workspaceId` or `diagramId`).

Shared response types (all fields shown are strings unless noted):

- `WorkspaceSummary = {id, name, ownerId, role: "owner" | "member", createdAt, updatedAt}` (ISO-8601 UTC timestamps). `role` is derived from `ownerId` and the authenticated user; owned and shared workspaces are both returned.
- `WorkspaceMember = {userId, email, displayName, role: "owner" | "member", joinedAt}`.
- `DiagramSummary = {id, workspaceId, name, createdBy, version: number, createdAt, updatedAt}`.
- `DiagramDetail = DiagramSummary & {document: DiagramDocument}` where the initial document is `{schemaVersion: 1, version: 1, nodes: [], edges: []}`. `version` starts at 1 and equals `document.version`.

Workspace endpoints:

- `GET /api/workspaces` → `200 {workspaces: WorkspaceSummary[]}`. Returns only workspaces where the current user has a membership row (owned and shared), newest first.
- `POST /api/workspaces` — JSON `{name}` (trimmed, 1–120 characters) → `201 {workspace: WorkspaceSummary}` with `role: "owner"`; creates workspace and owner membership atomically. Errors: `400 VALIDATION_ERROR` (`fieldErrors.name` or `fieldErrors.form`); `409` not issued for creation.
- `GET /api/workspaces/:id` → `200 {workspace: WorkspaceSummary}`. `400 VALIDATION_ERROR` for malformed id; `404 NOT_FOUND` with `"Workspace not found."` for a nonexistent workspace or one the user does not belong to (identical response, no existence disclosure).
- `GET /api/workspaces/:id/members` → `200 {members: WorkspaceMember[]}` including the owner with `role: "owner"`. `400 VALIDATION_ERROR`; `404 NOT_FOUND` for nonexistent/inaccessible workspace.
- `POST /api/workspaces/:id/members` — owner-only, JSON `{email}` normalized (trimmed/lower-cased) with the S1 email rule → `201 {member: WorkspaceMember}` with `role: "member"`. Errors: `400 VALIDATION_ERROR` (`fieldErrors.email` or `fieldErrors.form`); `403 FORBIDDEN` (`"Only the workspace owner can perform this action."`) for an ordinary member; `404 NOT_FOUND` for a nonexistent or inaccessible workspace (outsider); `404 USER_NOT_FOUND` (`"No registered account found for this email."`) for an unknown registered email; `409 ALREADY_MEMBER` (`"This user is already a member of this workspace."`) for duplicates, adding the owner again, or concurrent duplicate attempts (enforced by the database unique constraint). No invitation emails, tokens, public links or user directory exist.
- `DELETE /api/workspaces/:id/members/:userId` — owner-only removal of one regular member's membership → `204` with an empty body. Only the `workspace_memberships` row is deleted; the user account, sessions, workspace, diagrams, review records and their attributions, and memberships in other workspaces stay intact. Errors: `400 VALIDATION_ERROR` with `fieldErrors.id`/`fieldErrors.userId` for malformed route UUIDs; `401 UNAUTHENTICATED`; `403 FORBIDDEN_ORIGIN`; `403 FORBIDDEN` (`"Only the workspace owner can perform this action."`) for an ordinary-member caller; `403 FORBIDDEN` (`"The workspace owner cannot be removed."`) when the owner targets themselves or the owner account; `404 NOT_FOUND` (`"Workspace not found."`) for a nonexistent or inaccessible workspace (identical non-disclosure); `404 NOT_FOUND` (`"Member not found."`) for an unknown user, a user in another workspace, or an already-removed member (identical response). One transaction locks the workspace row `FOR UPDATE`, then every workspace diagram row in id order `FOR UPDATE`, then deletes the scoped membership row. A diagram edit that acquires its diagram lock first commits before revocation; an edit that wakes after revocation commits sees the deleted membership in its locked re-check and is rejected without writing. After commit, only the removed member's sockets in that workspace's diagram rooms receive the terminal `ACCESS_REVOKED` error and close code `4403`; other members and other workspaces stay connected. The member can later be added again through the existing owner add flow.

Diagram endpoints (workspace membership required; owners and ordinary members may list/create/retrieve):

- `GET /api/workspaces/:id/diagrams` → `200 {diagrams: DiagramSummary[]}` ordered newest first. `400 VALIDATION_ERROR`; `404 NOT_FOUND` with `"Workspace not found."` for nonexistent/inaccessible workspace.
- `POST /api/workspaces/:id/diagrams` — JSON `{name}` (trimmed, 1–120 characters) → `201 {diagram: DiagramDetail}` with the valid empty v1 document above. Errors: `400 VALIDATION_ERROR` (`fieldErrors.name`/`fieldErrors.form`); `404 NOT_FOUND` for nonexistent/inaccessible workspace. Only this user's membership in the parent workspace grants creation.
- `GET /api/workspaces/:workspaceId/diagrams/:diagramId` → `200 {diagram: DiagramDetail}` only when the user belongs to `workspaceId` and the diagram belongs to that same workspace. `400 VALIDATION_ERROR` (`fieldErrors.workspaceId`/`diagramId`); `404 NOT_FOUND` with `"Diagram not found."` for nonexistent/inaccessible diagrams or mismatched workspace/diagram identifiers (identical response in all cases).
- `GET /api/diagrams/:id` → `200 {diagram: DiagramDetail}` when the user is a member of the diagram's actual parent workspace. `400 VALIDATION_ERROR`; `404 NOT_FOUND` with `"Diagram not found."` for nonexistent diagrams or outsiders (identical response).

No diagram mutation exists in S2A; S3A adds the single version-checked save below.

## Implemented S3A contract

`PUT /api/workspaces/:workspaceId/diagrams/:diagramId` — authenticated, same-origin and JSON. Body `{document: DiagramDocument}` where `document` is the v1 document `{schemaVersion: 1, version, nodes, edges}`. `document.version` is the last committed version the client loaded and is the expected version; there is no separate expected-version field and no other request shape. `document.version` must equal the stored row version.

- Success: `200 {diagram: DiagramDetail}` from the committed row. `diagram.version` and `diagram.document.version` both advance by exactly one together, `updatedAt` refreshes, and the returned nodes/edges are the validated submitted nodes/edges. Owners and ordinary members may save.
- `400 VALIDATION_ERROR` with `fieldErrors` for malformed `workspaceId`/`diagramId` or an invalid body/document. Validation covers required fields, supported node types and shape variants, finite in-range positions, optional canonical node sizes (96–2,000 wide and 44–2,000 high), node/edge/label/ID/color bounds, unique element IDs across the document, edge endpoints that reference existing node IDs, and unsupported keys at document/node/edge/position/size level. Invalid documents are never repaired or partially saved.
- `401 UNAUTHENTICATED`; `403 FORBIDDEN_ORIGIN`; `400 INVALID_CONTENT_TYPE`; `400 INVALID_REQUEST` for malformed JSON; `413 PAYLOAD_TOO_LARGE` with `"Request body is too large."` above the save route's 4 MiB body limit (existing global rules, with a route-specific limit that covers the documented document bounds).
- `404 NOT_FOUND` with `"Diagram not found."` for an outsider, a nonexistent diagram, or a mismatched workspace/diagram pair. All three responses are identical and disclose nothing.
- `409 VERSION_CONFLICT` with `"This diagram changed since you loaded it. Reload and try again."` when `document.version` is stale. The transaction rolls back and the newer document is unchanged.
- Concurrent saves using the same expected version cannot both succeed: the row lock serializes them and the later transaction observes the incremented version.

The save transaction is the authoritative write path. S5 realtime operations reuse the same validation and locked persist service rather than writing diagram JSONB directly.

## Implemented S5B realtime contract

`GET /ws` upgrades to an authenticated WebSocket when the upgrade `Origin` exactly matches `APP_ORIGIN` and the `parley_session` cookie resolves to a live session. Rejected upgrades return the HTTP error envelope (`403 FORBIDDEN_ORIGIN` or `401 UNAUTHENTICATED`) without opening a socket. The transport is outside `/api/`, so the `/api/` unsafe-method JSON/origin hook does not apply; the upgrade performs its own exact origin and cookie checks.

The wire messages, error codes, frame bound (64 KiB), session rechecks, per-diagram ordering, replay behaviour, HTTP PUT version-gap exposure and resync rules are defined in the [realtime protocol](realtime-protocol.md). Message types are shared in `packages/shared/src/index.ts`.

## Implemented S8A comment-thread contract

Contextual comment threads are durable relational records scoped to one diagram and anchored to one node or edge of its current graph. They never touch the diagram document, its version, operation receipts or realtime delivery: comment writes run inside the same locked diagram write transaction as graph mutations, and the graph is byte-for-byte unchanged afterwards. Shared request/response types and `commentLimits` live in `packages/shared/src/index.ts`; the API mirrors the limits locally with a drift-guard test.

Shared response types (ISO-8601 UTC timestamps):

- `CommentAuthor = {id: string (UUID), displayName: string}` — the account that wrote a thread or reply; email is never included.
- `CommentAnchor = {kind: "node" | "edge", id: string, label: string}` — the anchored element's kind, stable graph id, and the label snapshotted when the thread was created (edges without a label snapshot as `""`).
- `ThreadReply = {id, threadId, author: CommentAuthor, body, createdAt}`.
- `CommentThread = {id, diagramId, anchor: CommentAnchor, anchorAvailable: boolean, author: CommentAuthor, body, resolvedAt: string | null, resolvedBy: string | null, createdAt, replies: ThreadReply[]}`. `anchorAvailable` is computed against the diagram's current committed graph at read time: `false` means the anchored element no longer exists (deleted), while the thread, replies and resolution remain fully readable. `resolvedBy` is the resolver's user id.

Endpoints (all authenticated; the workspace/diagram pair is authorized exactly like the nested diagram routes):

- `GET /api/workspaces/:workspaceId/diagrams/:diagramId/threads` → `200 {threads: CommentThread[]}`. Threads are ordered oldest first (`created_at` ascending, then thread id), each with its replies ordered oldest first. There is no pagination; the documented bounds cap a diagram at 200 threads and a thread at 200 replies.
- `POST /api/workspaces/:workspaceId/diagrams/:diagramId/threads` — JSON `{anchorKind: "node" | "edge", anchorId: string, body: string}` → `201 {thread: CommentThread}`. `anchorId` must match an existing element of that kind in the current graph (exact, case-sensitive, never trimmed); `body` is trimmed to 1–2000 characters. The anchor check runs under the diagram write lock, so a concurrent delete cannot produce a half-valid create. Errors: `400 VALIDATION_ERROR` with `fieldErrors` (`anchorKind`, `anchorId` for malformed input; `anchorId` with `"Anchor the thread to an element in this diagram."` when the element is absent or of the other kind; `body`; `form` when a bound is exhausted; unsupported keys are rejected per key).
- `POST /api/workspaces/:workspaceId/diagrams/:diagramId/threads/:threadId/replies` — JSON `{body: string}` → `201 {reply: ThreadReply}`. The thread must belong to the route's diagram. Errors: `400 VALIDATION_ERROR`; `404 NOT_FOUND "Thread not found."` (see below).
- `POST /api/workspaces/:workspaceId/diagrams/:diagramId/threads/:threadId/resolve` — body ignored (JSON content type still enforced) → `200 {thread: CommentThread}`. Any workspace participant with access to the diagram (owner or member) may resolve any of its threads, including threads created by others and threads whose anchor was deleted. Resolution is terminal and idempotent: re-resolving returns `200` with the original `resolvedAt`/`resolvedBy` unchanged, and there is no reopen route.

Errors, for every route above:

- `401 UNAUTHENTICATED` without a live session; `403 FORBIDDEN_ORIGIN` / `400 INVALID_CONTENT_TYPE` on unsafe methods per the global rules; `400 INVALID_REQUEST` for malformed JSON; `400 VALIDATION_ERROR` with `fieldErrors.workspaceId`/`diagramId`/`threadId` (`"Enter a valid identifier."`) for malformed route UUIDs.
- `404 NOT_FOUND "Diagram not found."` — identical for an outsider, a nonexistent diagram and a mismatched workspace/diagram pair, matching the S2A/S3A diagram routes.
- `404 NOT_FOUND "Thread not found."` — identical for an unknown thread id and a thread that belongs to a different diagram (a mismatched diagram/thread pairing never leaks the thread). Access is re-checked against the route's workspace/diagram pair on every thread lookup.
- There is no edit, delete, reopen, mention or notification route, and no realtime comment delivery; comment reads are HTTP-only.

Removed-anchor behaviour: deleting a node or edge through any graph mutation path (socket operations or HTTP save) never deletes or re-points comment rows. The next threads read reports `anchorAvailable: false` with the creation-time label preserved as the last known label, and the thread stays readable and replyable. Two known limitations: the stored label is the label at thread creation, so a later rename is not reflected for a since-deleted element; and if a future element reuses a deleted element's id, old threads report `anchorAvailable: true` again because anchors are matched by the diagram's stable-ID rules.

## Implemented S9A revision contract

Named revisions are immutable snapshots of one diagram's committed document. Shared request/response types and `revisionLimits` live in `packages/shared/src/index.ts`; the API mirrors the limits locally with a drift-guard test.

Shared response types (ISO-8601 UTC timestamps):

- `RevisionAuthor = {id: string (UUID), displayName: string}` — the account that captured the revision; email is never included.
- `DiagramRevisionSummary = {id, diagramId, name, sourceVersion: number, author: RevisionAuthor, createdAt}` — list metadata without the JSONB body. `sourceVersion` is the committed `diagrams.version` the snapshot captured and always equals `document.version` on the detail payload.
- `DiagramRevisionDetail = DiagramRevisionSummary & {document: DiagramDocument}` — the full snapshot. The stored document is byte-for-byte the committed document at `sourceVersion`; later graph edits never mutate a stored revision.

Endpoints (all authenticated; the workspace/diagram pair is authorized exactly like the nested diagram routes):

- `POST /api/workspaces/:workspaceId/diagrams/:diagramId/revisions` — JSON `{name}` (trimmed, 1–120 characters) → `201 {revision: DiagramRevisionDetail}`. The request carries only the name: the captured document and its version are read server-side from the locked diagram row, the author comes from the authenticated session and the timestamp from the database — no graph or authored identity is ever accepted from the client. The capture runs inside the shared diagram write lock (`withLockedDiagram`), so the document and version can never come from different commits and a racing graph write serializes before or after the snapshot (see overlap semantics below). Errors: `400 VALIDATION_ERROR` with `fieldErrors` (`name`, `form` when the bound is exhausted, unsupported keys per key); `404 NOT_FOUND "Diagram not found."`.
- `GET /api/workspaces/:workspaceId/diagrams/:diagramId/revisions` → `200 {revisions: DiagramRevisionSummary[]}`. Metadata only — the JSONB snapshot is intentionally not selected, so a list response never carries documents. Ordered oldest first (`created_at` ascending, then revision id as the tiebreaker). There is no pagination; the documented bound caps a diagram at 200 revisions.
- `GET /api/workspaces/:workspaceId/diagrams/:diagramId/revisions/:revisionId` → `200 {revision: DiagramRevisionDetail}` with the full snapshot. The lookup requires the exact route diagram.

Errors, for every route above:

- `401 UNAUTHENTICATED` without a live session; `403 FORBIDDEN_ORIGIN` / `400 INVALID_CONTENT_TYPE` on unsafe methods per the global rules; `400 INVALID_REQUEST` for malformed JSON; `400 VALIDATION_ERROR` with `fieldErrors.workspaceId`/`diagramId`/`revisionId` (`"Enter a valid identifier."`) for malformed route UUIDs.
- `404 NOT_FOUND "Diagram not found."` — identical for an outsider, a nonexistent diagram and a mismatched workspace/diagram pair, matching every other diagram route. An outsider requesting a real revision id receives this same response (diagram access is checked first), so revision IDs disclose nothing to non-participants.
- `404 NOT_FOUND "Revision not found."` — returned only to a caller with diagram access: identical for an unknown revision id and a revision that belongs to a different diagram (a mismatched diagram/revision pairing never leaks the snapshot).
- `400 VALIDATION_ERROR` with `fieldErrors.form` (`"This diagram has reached the maximum of 200 revisions."`) when the per-diagram bound is exhausted. Racing creates serialize on the diagram write lock, so the bound holds under concurrency.
- There is no rename, edit, delete, restore, branch or comparison route, and no realtime delivery; revision reads are HTTP-only. Creating a revision never changes the live document, its version or `updated_at`, never writes an operation receipt and never broadcasts to a joined diagram room.

Overlap semantics (no expected-version guard): the approved revision contract has no client-supplied expected-version field, so a snapshot request captures whatever committed document/version pair is current when the diagram write lock is acquired. A graph edit that overlaps a snapshot request serializes before it (the snapshot includes the edit) or after it (the snapshot predates the edit); either way the stored document matches its recorded `sourceVersion` exactly, because both are read from the single locked row in one transaction.

## Implemented S10A decision-note contract

A decision note is a durable relational record scoped to one diagram. It records why a diagram changed, optionally linking an immutable revision of that same diagram. Notes are separate from diagram JSONB, operation receipts, revision snapshots and realtime delivery: creating a note only inserts a decision row, so the live document, its version, `updated_at`, receipts, revision snapshots and joined diagram rooms are untouched. Shared request/response types and `decisionLimits` live in `packages/shared/src/index.ts`; the API mirrors the limits locally with a drift-guard test.

Shared response types (ISO-8601 UTC timestamps):

- `DecisionAuthor = {id: string (UUID), displayName: string}` — the account that recorded the note; email is never included.
- `DecisionRevisionReference = {id, name, sourceVersion: number}` — the optional linked revision reduced to what the list needs to show the reference and open the existing read-only revision view. The snapshot document is never embedded in a decision response.
- `DiagramDecision = {id, diagramId, title, explanation, author: DecisionAuthor, revision: DecisionRevisionReference | null, createdAt}`. `revision: null` is a valid note without a link and is distinguishable from any linked note.

Endpoints (all authenticated; the workspace/diagram pair is authorized exactly like the nested diagram routes):

- `POST /api/workspaces/:workspaceId/diagrams/:diagramId/decisions` — JSON `{title: string, explanation: string, revisionId?: string | null}` → `201 {decision: DiagramDecision}`. `title` is trimmed to 1–120 characters and `explanation` to 1–2000 characters. `revisionId` may be omitted or `null` (no link) or the UUID of an existing revision of the same diagram. The author comes from the authenticated session and the timestamp from the database — no author or timestamp is accepted from the client. Creation runs inside the shared diagram write lock, so the optional revision check and the per-diagram bound are serialized with graph and revision writes. Errors: `400 VALIDATION_ERROR` with `fieldErrors` (`title`, `explanation`, `revisionId`, unsupported keys per key, `form` when the bound is exhausted); `404 NOT_FOUND "Diagram not found."`.
- `GET /api/workspaces/:workspaceId/diagrams/:diagramId/decisions` → `200 {decisions: DiagramDecision[]}`. Ordered newest first (`created_at` descending, then decision id descending) so the most recent decision is first and the order is stable. There is no pagination; the documented bound caps a diagram at 200 decisions. List responses never carry revision documents.

Errors, for both routes:

- `401 UNAUTHENTICATED` without a live session; `403 FORBIDDEN_ORIGIN` / `400 INVALID_CONTENT_TYPE` on unsafe methods per the global rules; `400 INVALID_REQUEST` for malformed JSON; `400 VALIDATION_ERROR` with `fieldErrors.workspaceId`/`diagramId` (`"Enter a valid identifier."`) for malformed route UUIDs.
- `404 NOT_FOUND "Diagram not found."` — identical for an outsider, a nonexistent diagram and a mismatched workspace/diagram pair, matching every other diagram route.
- Unknown, malformed and foreign revision references are rejected identically with `400 VALIDATION_ERROR` and `fieldErrors.revisionId` (`"Select a revision from this diagram."`), so the response never reveals whether another diagram's revision exists. The same check runs under the diagram write lock and the database composite foreign key enforces the same-diagram relationship.
- `400 VALIDATION_ERROR` with `fieldErrors.form` (`"This diagram has reached the maximum of 200 decisions."`) when the per-diagram bound is exhausted.
- There is no detail, edit, delete, workflow, assignment, approval or voting route, no comments on notes, and no realtime decision delivery; decision reads are HTTP-only.

## Cross-cutting rules (S1)

- Unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) under `/api/` require the exact `Origin` header equal to `APP_ORIGIN` (`403 FORBIDDEN_ORIGIN` otherwise, including a missing origin) and a JSON content type (`400 INVALID_CONTENT_TYPE`). The Vite development proxy forwards the browser's origin unchanged. No wildcard CORS is configured.
- Session cookie: `parley_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, host-only (no `Domain`), `Secure` when `APP_ORIGIN` is HTTPS, absolute expiry seven days. Tokens are 32 random bytes; PostgreSQL stores only their SHA-256 hash.
- Login and registration are rate limited to 20 attempts per 60 seconds per IP per endpoint in-process; `429` includes `Retry-After: 60`.
- Protected routes use the reusable `createRequireAuth` guard, which populates `request.authUser` and returns `401 UNAUTHENTICATED`. Resource membership/authorization is a separate layer implemented in S2A (`apps/api/src/access/resource-access.ts`); supplied IDs never grant access.
- Require exact `APP_ORIGIN` and JSON for unsafe browser requests (including auth), reject missing origin and avoid wildcard CORS. Authorize every nested ID against its parent.

## Internal operation service

S5A provides `applyDiagramOperation` for trusted backend callers. The [operation contract](realtime-protocol.md#operation-persistence-contract) defines the input and receipt. HTTP PUT retains its expected-version rule across operation writes and uses the same locked persistence function. S5B calls this service for every socket operation and never writes diagram JSONB directly.
