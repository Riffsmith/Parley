# Parley session completion report

### Session identity

- Session ID: S3A (subdivision of S3)
- Assigned objective: authoritative validated, version-checked diagram document save API and shared save contract, so an authenticated workspace owner or member can save a valid edit to an existing diagram and read it back through the existing protected detail endpoint.
- Final status: `ACCEPTED` (parent S3 remains `IN_PROGRESS`; S3B is `NOT_STARTED`).
- Associated requirements: DIAG, DATA.
- Scope guard: S3B and later work were not started. No React Flow, web app, canvas, autosave, realtime/WebSocket, dependency, lockfile, migration or schema change was made. The existing nested workspace/diagram route family, same-origin/auth rules, v1 document, stable IDs and established limits are unchanged.

### Repository and delegation

- Initial Git state: clean working tree on `main` at `39a0c08`; configured remote `origin` is `git@github.com-personal:riffsmith/Parley.git`.
- Baseline before S3A: S2A, S2B, S2C and the parent S2 ACCEPTED, with 11 files / 103 passing tests.
- Runtime subagent delegation was available. One backend implementation owner worked in the reserved `apps/api/src/diagrams/*` and `apps/api/test/*` slice; an independent non-browser QA reviewer inspected the actual diff, contract and tests. The orchestrator retained the shared contract, architecture/decision docs, integration review, final checks and Git policy.
- No agent staged, committed, pushed, created a branch/worktree or otherwise published repository changes.
- `AGENTS.md` is ignored and untracked through `.gitignore`; S3A did not modify it. The staging command below lists only intended S3A files; no `.env`, generated output, local environment files or unrelated owner changes are included.

### Skills and design influence

- `.agents/skills/react-flow-skill/SKILL.md` was consulted only at its entry point for document-shape compatibility, because S3A changes no canvas or React Flow code. No `references/*.md` file was needed.
- `.agents/skills/frontend-design/SKILL.md` was not needed because S3A adds no interface work.
- No Karpathy skill is installed; only `react-flow-skill` and `frontend-design` exist under `.agents/skills/`.

### Implemented authoritative save

- `packages/shared/src/index.ts`: added `SaveDiagramRequest` (`{document: DiagramDocument}`) and the bounded `diagramLimits` contract (500 nodes, 1000 edges, 128-character element IDs, 200-character labels, 32-character color tokens, ±1,000,000 coordinates, maximum expected version 2,147,483,646).
- `apps/api/src/diagrams/validation.ts`: `validateSaveDiagramInput` is the authoritative document validator. It enforces required fields, the eight supported node types, `rectangle`/`ellipse` only on `type: "shape"` (and forbidden elsewhere), finite in-range positions, count/ID/label/color bounds, unique element IDs across nodes and edges, valid edge references (self-loops allowed), and unknown-key rejection at body/document/node/edge/position level. It rebuilds a canonical document without trimming, repairing, deduplicating, reordering or dropping. A null-prototype field-error map guarantees an own `__proto__` root key is recorded instead of silently accepted. Local limit constants mirror `diagramLimits` and are guarded by a unit drift test.
- `apps/api/src/diagrams/service.ts`: `saveDiagramDocument` calls `findDiagramAccess` (identical non-disclosing `null` for outsider, missing or mismatched resources), then opens one transaction, locks the diagram row with `SELECT ... FOR UPDATE` filtered by diagram ID and workspace ID, compares the locked row version with the submitted expected version, and commits `version + 1` in both the row and document with a fresh `updatedAt`. It returns the committed `DiagramDetail` through the existing mapper. A stale expected version raises before any write, so no data changes. Concurrent same-version saves serialize on the row lock and only one commits. The update predicate mirrors the lock (diagram ID plus workspace ID).
- `apps/api/src/diagrams/errors.ts`: new `DiagramVersionConflictError`. `DiagramNotFoundError` stays in `../access/errors.ts` so retrieval and save share one class.
- `apps/api/src/diagrams/routes.ts`: added authenticated, same-origin `PUT /api/workspaces/:workspaceId/diagrams/:diagramId` with a route-specific 4 MiB body limit (all documents inside the documented logical bounds fit; other routes keep the 1 MiB default). It maps malformed identifiers/bodies to `400 VALIDATION_ERROR`, version conflicts to `409 VERSION_CONFLICT`, and not-found to the shared `404 NOT_FOUND "Diagram not found."`.
- `apps/api/src/app.ts`: maps Fastify's body-too-large error to a sanitized `413 PAYLOAD_TOO_LARGE "Request body is too large."` before the generic 500 path. No other error handling changed.
- No migration was needed: the existing `diagrams.document` JSONB column and `version` integer already support the contract. S5 realtime operations must reuse this validation and locked-write service rather than writing diagram JSONB directly.

### Route contract

- Request: `PUT /api/workspaces/:workspaceId/diagrams/:diagramId`, body exactly `{document: {schemaVersion: 1, version, nodes, edges}}`. `document.version` is the last committed version the client loaded and is the expected version; there is no separate expected-version field, and the server never trusts it as the next version.
- Success: `200 {diagram: DiagramDetail}`. `diagram.version` and `diagram.document.version` both become expected `+ 1`, `updatedAt` refreshes, and the submitted nodes/edges are persisted verbatim after validation.
- Errors: `401 UNAUTHENTICATED`; `403 FORBIDDEN_ORIGIN`; `400 INVALID_CONTENT_TYPE`; `400 INVALID_REQUEST` for malformed JSON; `413 PAYLOAD_TOO_LARGE` above 4 MiB; `400 VALIDATION_ERROR` with `fieldErrors` keyed by path; identical `404 NOT_FOUND "Diagram not found."` for outsider, missing diagram or mismatched workspace/diagram pair; `409 VERSION_CONFLICT "This diagram changed since you loaded it. Reload and try again."` with no data change.

### Review and remediation

Independent non-browser QA reviewed the actual source, tests and diff and reported no code blockers. Its findings were addressed as follows:

- **Medium (ledger):** added the S3A row and status in `docs/implementation/task-breakdown.md`, set the parent S3 to `IN_PROGRESS` and S3B to `NOT_STARTED`, and recorded the slice note.
- **Medium (handover):** updated all four handover files for S3A.
- **Low (transport vs logical bound):** set the route-specific 4 MiB limit, mapped oversized bodies to sanitized `413`, and added tests for both the rejection and a valid document above the old 1 MiB default.
- **Low (shared/API drift):** added a unit test asserting every mirrored save limit equals shared `diagramLimits`.
- **Nit (update predicate):** the update now filters by diagram ID and workspace ID like the lock.
- **Nit (`updatedAt`):** the happy-path integration test asserts the returned `updatedAt` is at or after a captured pre-save time.

An orchestrator review also closed a strict-validation edge: an own `__proto__` root key previously bypassed the unknown-key rule through the plain-object setter. The error map is now null-prototype and a focused regression test covers it.

### Automated verification

Final orchestrator results (run after all remediation):

| Check               | Result                                                |
| ------------------- | ----------------------------------------------------- |
| `pnpm typecheck`    | Passed: shared, API and web                           |
| `pnpm lint`         | Passed                                                |
| `pnpm format:check` | Passed                                                |
| `pnpm test`         | Passed: 13 files, 128 tests, 0 failed/skipped         |
| `pnpm build`        | Passed: API TypeScript and web Vite production builds |
| `git diff --check`  | Passed                                                |

Test composition: 103 preserved tests plus 25 new API tests in `apps/api/test/diagram-document.unit.test.ts` and `apps/api/test/diagrams-save.integration.test.ts`. The full command ran the real-PostgreSQL integration suites against the isolated test database. New coverage includes canonical acceptance; malformed bodies and unknown keys at every level (including an own `__proto__`); schemaVersion/version bounds; count, ID, label, color and coordinate limits (including exact-limit acceptance); duplicate IDs across nodes and edges; dangling versus allowed self-loop edges; shape rules; mirrored-limit drift; create v1 → save v2 → fetch through the nested GET and a direct row check; owner and member save; identical non-disclosing 404s with unchanged data; malformed payloads with unchanged data; stale 409 with the newer document intact; two concurrent same-version saves yielding exactly one 200 and one 409; unauthenticated 401; missing origin 403; wrong content type; malformed JSON; oversized 413; and a valid above-1-MiB save.

Existing S2 tests remain in `apps/api/test/workspaces.integration.test.ts` and pass unchanged within the 128. No web, dependency or lockfile change was introduced.

### Owner-host verification

The owner completed verification on the owner host and accepted S3A. `pnpm install` reported up to date; `pnpm db:up` started a healthy PostgreSQL container; `pnpm db:migrate` reported `Database migrations applied`; the focused save/validation suite passed 25/25 (10 integration + 15 unit); and the full suite passed 13 files / 128 tests. Against the development database with a real workspace, diagram and session, a nested GET returned the empty v1 document at version 1 with `200`; a PUT with the same expected version saved a router node and self-loop edge, returning `200` with row and document version `2` and a refreshed `updatedAt`; a re-fetch returned the same document at version 2; and replaying the stale version-1 save returned `409 VERSION_CONFLICT` with no change. The member-save and outsider/mismatched-404 paths remain covered by the real-PostgreSQL integration suite.

The recipe below was used for the manual check and is retained for future backend acceptance. Because `pnpm test` uses the independent `TEST_DATABASE_URL` database, these steps confirm the development database path. Preserve the existing `.env` and owner data:

```sh
pnpm install
pnpm db:up
pnpm db:migrate
pnpm test
```

Start the API (a browser is not required for these steps):

```sh
pnpm dev:api
```

A minimal end-to-end check, using the owner's own session cookie from a signed-in browser and a real workspace/diagram. Replace the IDs and cookie value. First read the current document:

```sh
curl -s -b "parley_session=<session-token>" \
  http://127.0.0.1:3001/api/workspaces/<workspaceId>/diagrams/<diagramId>
```

Expect `200` with `document.version` equal to the row version. Save a valid edit that adds one node and one edge, using that version as the expected version:

```sh
curl -s -b "parley_session=<session-token>" \
  -H "Origin: http://127.0.0.1:5173" \
  -H "Content-Type: application/json" \
  -X PUT \
  --data '{"document":{"schemaVersion":1,"version":1,"nodes":[{"id":"n1","type":"router","position":{"x":0,"y":0},"label":"Core"}],"edges":[{"id":"e1","source":"n1","target":"n1","label":"loop"}]}}' \
  http://127.0.0.1:3001/api/workspaces/<workspaceId>/diagrams/<diagramId>
```

Expect `200`, with `version` and `document.version` both `2` and the submitted node/edge returned. Re-fetch the nested GET and confirm the same document at version 2. Repeat the same `PUT` with the old `version: 1`: expect `409 VERSION_CONFLICT` and an unchanged document. As the workspace owner and as an ordinary member, a valid save must succeed; as an outsider, or with a diagram ID paired to a different workspace, the response must be the identical `404 NOT_FOUND "Diagram not found."` with no protected data. No canvas exists yet; S3B adds it.

### Files changed

- Backend/shared: `apps/api/src/diagrams/validation.ts`, `service.ts`, `routes.ts`, `errors.ts` (new), `apps/api/src/app.ts`, `packages/shared/src/index.ts`.
- Tests: `apps/api/test/diagram-document.unit.test.ts` (new), `apps/api/test/diagrams-save.integration.test.ts` (new).
- Documentation: `README.md`, `docs/architecture/{api-contracts,backend-architecture,database-model,diagram-document,frontend-architecture,realtime-protocol}.md`, `docs/decisions/{diagram-persistence,realtime-synchronization}.md`, `docs/implementation/task-breakdown.md`, and all four handover files.
- Unchanged: `apps/web`, dependencies, lockfile, database schema/migrations, existing backend integration tests, `AGENTS.md`.

### Owner-only Git commands

The actual branch is `main` and remote is `origin`. Inspect read-only first:

```sh
git status --short --branch
git diff --stat
git diff --check
git diff -- apps/api/src packages/shared/src
git diff -- docs README.md
git ls-files --others --exclude-standard
git log -5 --oneline
git branch --show-current
git remote -v
```

Stage only the intended S3A paths (no ignored files, `.env`, generated output or unrelated owner changes), then review the staged diff before committing:

```sh
git add -- \
  apps/api/src/app.ts \
  apps/api/src/diagrams/errors.ts \
  apps/api/src/diagrams/routes.ts \
  apps/api/src/diagrams/service.ts \
  apps/api/src/diagrams/validation.ts \
  apps/api/test/diagram-document.unit.test.ts \
  apps/api/test/diagrams-save.integration.test.ts \
  packages/shared/src/index.ts \
  README.md \
  docs/architecture/api-contracts.md \
  docs/architecture/backend-architecture.md \
  docs/architecture/database-model.md \
  docs/architecture/diagram-document.md \
  docs/architecture/frontend-architecture.md \
  docs/architecture/realtime-protocol.md \
  docs/decisions/diagram-persistence.md \
  docs/decisions/realtime-synchronization.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md

git diff --cached --stat
git diff --cached --check
git diff --cached

git commit -m "Save diagram changes safely"
git push origin main
```

### Next bounded session

S3A is ACCEPTED. The parent S3 stays IN_PROGRESS until S3B loads the document into a React Flow canvas and basic create/connect/move/delete edits survive save and reload. S3B must use the loaded `document.version` as the expected version, treat only a `200` as saved, refetch on `409`, and never add a second save path, persist UI state, or recycle element IDs. Do not start S3B, S4 or later sessions until separately authorised.
