# api contracts

Implemented in S1: `GET /api/health`, `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/session` and `POST /api/auth/logout`. Implemented in S2A: `GET/POST /api/workspaces`, `GET /api/workspaces/:id`, `GET/POST /api/workspaces/:id/members`, `GET/POST /api/workspaces/:id/diagrams`, `GET /api/workspaces/:workspaceId/diagrams/:diagramId` and `GET /api/diagrams/:id`. Planned for later: POST `/api/diagrams/:id/operations` (S3), and under diagrams `/threads` with nested replies/resolution, `/revisions` and comparison, and `/decisions`. Finalize those route schemas in their owning session.

## Implemented S1 contracts

- `GET /api/health` → `200 {"status":"ok"}`. Public liveness probe; no origin or session requirement.
- `POST /api/auth/register` — body `{email, displayName, password}` → `201 {"user": AuthUser}` and sets the session cookie. Errors: `400 VALIDATION_ERROR` with `fieldErrors` (`email`, `displayName`, `password`); `409 EMAIL_IN_USE`; `429 RATE_LIMITED`. Registration creates the account and establishes a session (auto sign-in).
- `POST /api/auth/login` — body `{email, password}` → `200 {"user": AuthUser}` and sets a fresh session cookie. Errors: `400 VALIDATION_ERROR`; `401 INVALID_CREDENTIALS` with the same generic message for unknown email and wrong password; `429 RATE_LIMITED`.
- `GET /api/auth/session` → `200 {"user": AuthUser}` for a valid, unexpired session; `401 UNAUTHENTICATED` when the cookie is missing, invalid or expired (expired rows are deleted).
- `POST /api/auth/logout` — JSON body `{}` → `204` with an empty body, deletes the session row and clears the cookie. Idempotent without a session. Replaying the old cookie fails all protected requests.

`AuthUser` is `{id: string (UUID), email: string (normalized lowercase), displayName: string, createdAt: string (ISO-8601 UTC)}`. Password hashes and session token hashes never appear in responses.

Errors use `{error:{code,message}}` and optional `fieldErrors` (`Record<string,string>`). Additional implemented codes: `INVALID_REQUEST` (malformed JSON), `INVALID_CONTENT_TYPE` (`400`), `FORBIDDEN_ORIGIN` (`403`), `RATE_LIMITED` (`429`), `NOT_FOUND` (`404`), `FORBIDDEN` (`403`, owner-only action), `USER_NOT_FOUND` (`404`), `ALREADY_MEMBER` (`409`), `INTERNAL_ERROR` (`500`, sanitized). Use `400` invalid, `401` no session, `403` forbidden origin/owner action, `404` inaccessible resource and `409` conflicts. Maintain the same envelope for future routes.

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

Diagram endpoints (workspace membership required; owners and ordinary members may list/create/retrieve):

- `GET /api/workspaces/:id/diagrams` → `200 {diagrams: DiagramSummary[]}` ordered newest first. `400 VALIDATION_ERROR`; `404 NOT_FOUND` with `"Workspace not found."` for nonexistent/inaccessible workspace.
- `POST /api/workspaces/:id/diagrams` — JSON `{name}` (trimmed, 1–120 characters) → `201 {diagram: DiagramDetail}` with the valid empty v1 document above. Errors: `400 VALIDATION_ERROR` (`fieldErrors.name`/`fieldErrors.form`); `404 NOT_FOUND` for nonexistent/inaccessible workspace. Only this user's membership in the parent workspace grants creation.
- `GET /api/workspaces/:workspaceId/diagrams/:diagramId` → `200 {diagram: DiagramDetail}` only when the user belongs to `workspaceId` and the diagram belongs to that same workspace. `400 VALIDATION_ERROR` (`fieldErrors.workspaceId`/`diagramId`); `404 NOT_FOUND` with `"Diagram not found."` for nonexistent/inaccessible diagrams or mismatched workspace/diagram identifiers (identical response in all cases).
- `GET /api/diagrams/:id` → `200 {diagram: DiagramDetail}` when the user is a member of the diagram's actual parent workspace. `400 VALIDATION_ERROR`; `404 NOT_FOUND` with `"Diagram not found."` for nonexistent diagrams or outsiders (identical response).

No diagram mutation, deletion, autosave or synchronization endpoint exists in S2A.

## Cross-cutting rules (S1)

- Unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) under `/api/` require the exact `Origin` header equal to `APP_ORIGIN` (`403 FORBIDDEN_ORIGIN` otherwise, including a missing origin) and a JSON content type (`400 INVALID_CONTENT_TYPE`). The Vite development proxy forwards the browser's origin unchanged. No wildcard CORS is configured.
- Session cookie: `parley_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, host-only (no `Domain`), `Secure` when `APP_ORIGIN` is HTTPS, absolute expiry seven days. Tokens are 32 random bytes; PostgreSQL stores only their SHA-256 hash.
- Login and registration are rate limited to 20 attempts per 60 seconds per IP per endpoint in-process; `429` includes `Retry-After: 60`.
- Protected routes use the reusable `createRequireAuth` guard, which populates `request.authUser` and returns `401 UNAUTHENTICATED`. Resource membership/authorization is a separate layer implemented in S2A (`apps/api/src/access/resource-access.ts`); supplied IDs never grant access.
- Require exact `APP_ORIGIN` and JSON for unsafe browser requests (including auth), reject missing origin and avoid wildcard CORS. Authorize every nested ID against its parent.
