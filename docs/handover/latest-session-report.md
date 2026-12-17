# S8A/S8B comments, S9A revisions and S9B history report

Day 1 and Day 2 are accepted, including the S7B owner checks (1–15). S8A (node/edge comment-thread backend) is committed (`df36039`) and remains `IMPLEMENTED_AWAITING_USER_VERIFICATION` pending its owner-host steps. S8B (Comments panel in the editor) is implemented and uncommitted in the working tree and is `IMPLEMENTED_AWAITING_USER_VERIFICATION`; parent S8 is IN_PROGRESS. S9A (named diagram revision backend) and S9B (History panel, read-only revision preview and two-revision comparison) are implemented and uncommitted in the working tree and are `IMPLEMENTED_AWAITING_USER_VERIFICATION`; the parent S9 is IN_PROGRESS. No browser was operated, automated or screenshotted in any slice. Canvas behavior, realtime paths and the backend are unchanged by S8B, S9A and S9B. Decision notes (S10) were not started. The S8/S9A owner checks below are kept verbatim and remain pending; the S9B checklist is retained for reference, with the owner's post-fix confirmation recorded in the S9B section. Nothing was marked accepted.

## What S8B implemented

The comments panel slice only, per the assigned S8B boundary:

- **`apps/web/src/api/comments.ts`** — the same-origin client for the four S8A nested routes (`GET/POST …/threads`, `POST …/threads/:threadId/replies`, `POST …/threads/:threadId/resolve`) built on `api/client.ts`. It requires the documented 200/201 statuses, narrows every response from `unknown`, validates bodies against `commentLimits`, and rejects a thread or reply whose `diagramId`/`threadId` does not match the request, so one diagram's response can never enter another diagram's panel state. Resolution posts an empty JSON object (the route enforces the JSON content type and ignores the body).
- **`apps/web/src/diagrams/comments.ts`** — the pure reducer and presentation helpers. Server-ordered threads (oldest first, id tiebreak); per-anchor new-thread drafts and per-thread reply drafts kept verbatim on failed submits; per-anchor/per-thread pending guards that ignore duplicate submissions; `createRequestGuard` generations so an old list response never overwrites a newer one; `anchorsRemoved` pruning that drops drafts and pending creates for anchors removed from the confirmed graph while stored threads survive; `cleared` that drops all panel data; UTC timestamp formatting; sanitized error mapping (server `fieldErrors` first, then documented 404/400 copy).
- **`apps/web/src/diagrams/DiagramComments.tsx`** — the panel. "This element" / "All threads" scope switch; a New discussion composer anchored to the selected element's actual stable ID and kind, captured at submit time so changing selection never redirects an in-flight post; the composer renders only when the anchor exists in the confirmed (committed) document, so an overlay-only element explains itself instead of offering a post the server would reject with 400. With no or multiple elements selected the panel explains how to start a thread and never picks an anchor. Opening a thread shows anchor, author, timestamps, body, replies in order, a reply composer and Mark resolved; resolution is terminal in the UI (the control disappears once `resolvedAt` is set, showing a Resolved badge) and replies stay available per the server contract, including on resolved and deleted-anchor threads. Removed anchors render the creation-time label with a `deleted` chip and the explanation that the discussion stays visible and open for replies; there is no jump-to-element affordance. Confirmed changes come only from server responses (created thread inserted in server order and opened, reply appended, resolved thread replaced); everything else arrives through the explicit Refresh button (spinner on the icon, disabled while a read is in flight). There is no polling and no socket delivery. 401 clears all panel state and calls the shared `AuthContext.expireSession` path with the expected user id.
- **`apps/web/src/pages/DiagramEditorPage.tsx`** — a Properties/Comments tab pair heads the existing right inspector column; the canvas column is untouched. Both panels stay mounted so an uncommitted Properties label draft survives switching, with the inactive panel `hidden` (out of display and tab order). F2 still opens Properties and places the caret at the end of the label even when Comments is showing, by deferring focus to an effect after the panel becomes visible. `keepDeletionInInspector` is applied to the comments panel so Backspace/Delete while typing stays in the text field and can never trigger the canvas delete shortcut.
- No backend, shared-contract, migration, dependency, lockfile or canvas-behavior change. No comment indicators on the canvas, no separate discussion page, no floating pins, no reopen/edit/delete/mention/notification surface.

## Independent QA (S8B record)

An independent non-browser QA subagent reviewed the S8B working-tree diff against the S8B requirements, the [API contract](../architecture/api-contracts.md) and the real S8A service, and reported **no blockers: 1 medium, 3 low, 4 nits**. All code findings were remediated in that session and re-verified; the dispositions:

- **M1 (fixed):** the header Refresh control could stay disabled and spinning if a refresh failed before any successful list load (`loadFailed` with no data never cleared `refreshing`). The reducer now clears both busy flags on every load failure and on a new initial read; a regression test covers the exact path.
- **L1 (fixed):** a confirmed create no longer steals the view from a thread the user opened while the post was in flight — the created thread is still inserted into the list, but an already-open thread stays open. Regression test added.
- **L2 (fixed):** the contract-defined `anchorKind` field error is now surfaced by the submit-error mapping instead of falling through to the generic message; mapping test extended.
- **L3 (fixed):** the create-response parser now also verifies the server echoed the requested `anchorKind`/`anchorId`, so a well-formed response for a different anchor cannot clear the wrong draft; rejection test added.
- **N1 (kept, deliberate):** the inspector tabs use `aria-pressed` toggle buttons rather than a full ARIA tablist (roving tabindex/arrow keys). This matches the in-panel scope tabs, stays fully keyboard-reachable and state-conveying; a real tablist pattern is future work if more inspector tabs arrive (S10 Decisions).
- **N2 (fixed):** composer error text is now programmatically associated with its textarea (`aria-describedby` + id on the error paragraph).
- **N3 (fixed):** redundant `lg:min-h-0` removed from the comments wrapper.
- **N4 (fixed):** the pre-snapshot state now shows its own honest copy ("Comments are available once the live diagram connects.") instead of reusing the element-not-saved message.
- The reviewer verified the rest of the requirements as met, including the deletion-shortcut isolation (the accepted Properties pattern plus React Flow's own input-target guard), the graph-write-path isolation (no socket/PUT/presence references in the panel; the page's "saveDiagram"/"PUT" source guard still holds), parse-level cross-diagram/cross-thread rejections, 401 routing through `AuthContext.expireSession`, and the test coverage list. Component-level wiring remains covered by code reading and the owner browser pass per the recorded no-DOM-testing-library limitation.

## Verification results from the S8B session (recorded)

- Environment: Node 26.13.1, pnpm 12.29.0, PostgreSQL 17 container (`parley-postgres-1`, healthy). The development `parley` database was never touched; only the isolated test database named in root `.env` (`TEST_DATABASE_URL`) was used and truncated.
- Focused new tests: `pnpm test apps/web/src/api/comments.test.ts apps/web/src/diagrams/comments.test.ts` — 2 files, 52 tests passed.
- Focused S8A+S8B suites: `pnpm test apps/web/src/api/comments.test.ts apps/web/src/diagrams/comments.test.ts apps/api/test/comments.integration.test.ts apps/api/test/comments-validation.unit.test.ts` — 4 files, 79 tests passed (the S8A baseline was re-run at session start: 2 files / 27 tests).
- Full regression: `pnpm test` — **29 files, 340 tests passed** (up from 27 files / 288), including all realtime, live-editor, save and real-PostgreSQL integration suites on isolated PostgreSQL. The final run repeated after the QA remediations.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` all passed. (The build's >500 kB chunk notice is the pre-existing React Flow bundle size, unchanged by this slice.)
- New frontend tests cover: API request/response handling and envelope mapping for all four routes (including mismatched diagram/thread/anchor rejections and transport failures); node, edge, none and multiple selection anchoring; anchor existence and live-label reads against the confirmed document; posting, reply and resolve state including duplicate-submit guards, failed-submit draft retention and no-view-stealing on a late create; removed-anchor pruning that preserves stored threads; refresh failing before the first load releasing the busy state; cleared-state non-exposure; request generations; and timestamp/count/error presentation.

## What S9A implemented

The named-revision backend slice only, per the assigned S9A boundary. No web code, editor UI, history panel, preview, comparison, restore, branch or decision-note surface exists.

- **`packages/shared/src/index.ts`** — `revisionLimits` (`nameMinLength: 1`, `nameMaxLength: 120`, `maxRevisionsPerDiagram: 200`), `RevisionAuthor`, `DiagramRevisionSummary` (`id`, `diagramId`, `name`, `sourceVersion`, `author`, `createdAt`), `DiagramRevisionDetail` (adds `document`), `CreateRevisionRequest` and the list/detail response types. `sourceVersion` is the committed `diagrams.version` the snapshot captured and always equals `document.version` on the detail payload.
- **Migration `apps/api/db/migrations/0004_long_stature.sql`** (with Drizzle snapshot `meta/0004_snapshot.json` and `_journal.json` entry) adds `diagram_revisions`: `id`, `diagram_id` (FK → diagrams, cascade), `created_by` (FK → users, restrict), `name` (trimmed 1–120 check), `version` (check ≥ 1), `document` (JSONB object check), `created_at`, and `diagram_revisions_diagram_id_idx`.
- **`apps/api/src/db/schema.ts`** — the matching `diagramRevisions` table with the same checks and index.
- **`apps/api/src/revisions/`** — `validation.ts` (mirrors `revisionLimits` with a drift-guard test; `{name}`-only request validation with a null-prototype field-error map, so the client can never supply the graph, its version or the author); `errors.ts` (`RevisionNotFoundError`, `RevisionLimitError`); `service.ts`; `routes.ts`. `apps/api/src/app.ts` registers the new module.
- **Capture semantics:** `createDiagramRevision` runs inside the shared diagram write lock (`withLockedDiagram`, the same boundary as HTTP saves, socket operations and comment writes) and reads `document` and `version` from the single locked diagram row — the pair can never mix commits. The request carries only the name; the author comes from the authenticated session and the timestamp from the database default. The per-diagram bound is counted under the lock. Only the revision row is committed: the live document, version, `updated_at`, operation receipts and realtime delivery are untouched. No code path ever updates a revision row, so later graph edits cannot mutate a stored snapshot. The approved contract has no expected-version field for snapshots, so the documented overlap semantics guarantee an overlapping edit serializes before or after the capture with the stored document always matching its recorded source version.
- **List and detail:** the list selects metadata columns only (the JSONB is never selected) ordered `created_at` ascending with the revision id tiebreak; detail looks up by `(id, diagram_id)` and returns the full snapshot. Outsider/missing/mismatched pairs get the identical `404 "Diagram not found."`; a caller with diagram access gets `404 "Revision not found."` for unknown or foreign revision ids.
- **`apps/api/test/test-database.ts`** — `clearTestData` now also truncates `diagram_revisions`.

## Independent QA (S9A)

An independent non-browser QA subagent reviewed the actual S9A working-tree diff against the approved requirements, the shared contracts and the S8A comment pattern this slice mirrors, and reported **no blockers: 1 low, 2 nits, 2 observations**. The reviewer verified the migration metadata chain, the locked atomic capture, authorization and non-disclosure at `toEqual` strictness, bound enforcement under a real concurrency race, structural and behavioral immutability, the no-side-effect guarantees including the socket control, and that no S8B file was touched by S9A. Dispositions:

- **L1 (fixed):** the revisions suite lacked the negative-route test the comments suite has; a "offers no rename, delete or restore route" test now asserts the global 404 envelope for those absent mutation routes and that the snapshot is untouched afterwards.
- **N1 (kept, deliberate):** the overlap test uses a fixed 150 ms wait before releasing the held row lock; it cannot fail spuriously because the holder's `FOR UPDATE` structurally prevents the capture from completing before `ROLLBACK`, so every asserted value stays deterministic.
- **N2 (kept, deliberate):** the list query has no SQL `LIMIT`; the 200-per-diagram bound is enforced at creation under the same lock every creator passes, exactly mirroring the unbounded S8A comment list.
- **O1 (corrected):** the reviewer believed the root `format:check` gate fails on `.sql` files; verified false — Prettier's glob run skips `.sql` (no inferred parser) and the gate passes, matching the pre-existing S8A migration behavior. Explicit-file Prettier invocations on a migration error out, which is a tooling-session note, not a gate failure.
- **O2 (no change):** the author display name is joined at read time rather than snapshotted; there is no user-update path, the stored author identity is the immutable user id, and the pattern matches comments.

## S9A verification results (this harness)

- Environment: same isolated PostgreSQL as the S8B session; the development `parley` database was never touched and no agent ran `pnpm db:migrate` against it. The migration was proven from a completely empty disposable database (`parley_test_s9a_migration_check_test`, migrated, verified, dropped).
- Focused new tests: `pnpm test apps/api/test/revisions-validation.unit.test.ts apps/api/test/revisions.integration.test.ts` — 2 files, 18 tests passed (5 unit + 13 real-PostgreSQL integration), re-run after the QA remediation.
- Full regression: `pnpm test` — **31 files, 358 tests passed** (up from the 340-test S8B baseline), including all realtime, live-editor, comments, save and real-PostgreSQL integration suites on isolated PostgreSQL.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` all passed.
- New API tests cover: authorized create/list/detail with metadata-only lists; A/B revisions capturing different committed versions (2 and 3) with each stored document matching its recorded source version; both snapshots surviving later edits (a socket operation to v3 and an HTTP save to v4) byte-for-byte; graph/version/`updated_at`/receipt invariance across a capture; a socket-level check that a joined room receives no frame for a revision creation (with a control operation broadcasting normally); a lock-serialization overlap test where the request waits behind a held row lock and captures exactly the committed pair; name validation (empty, whitespace, oversized, non-string, unsupported keys including `document`/`version`/`createdBy`, `__proto__`); the 200-revision bound including a racing-create pair at 199; the absent-mutation-route check (no rename/delete/restore route reaches a revision); outsider/mismatched/foreign-revision 404 identity; malformed route UUIDs; origin/content-type/JSON rules; and persistence across an app restart.

## What S9B implemented

The history/preview/comparison slice only, per the assigned S9B boundary. No backend, migration, dependency, shared-contract, graph-write or socket change was made. Three parallel implementation subagents built the API client, pure comparison and preview/presentation slices; the orchestrator built the history reducer/panel and editor integration. No browser was operated, automated or screenshotted.

- **`apps/web/src/api/revisions.ts`** — the same-origin client for the three S9A nested revision routes (`GET/POST …/revisions`, `GET …/revisions/:revisionId`) on the shared `api/client.ts` boundary. Requires documented 200/201 statuses, narrows every response from `unknown` (UUIDs, author metadata, timestamps, name bounds, positive `sourceVersion`, v1 document via the shared guard), rejects list/detail/create responses not matching the requested diagram/revision/echoed trimmed create name, preserves server list order, and requires detail `sourceVersion === document.version`. Create sends only `{name}`.
- **`apps/web/src/diagrams/revisionComparison.ts`** — pure, dependency-free `compareRevisionDocuments(before, after)` returning deterministic `added`/`removed`/`changed`, counts and `identical`. Matches nodes and edges by stable ID within kind, ignores document version/schema version, array order and UI-only state, and emits changed fields in fixed order with human-readable values (type, label, coordinates, shape, color, edge endpoints as label + id). Edge absent/`""` labels are equivalent, shape variants normalize rectangle, and identical snapshots produce no rows.
- **`apps/web/src/diagrams/DiagramRevisionPreview.tsx` and `revisionPresentation.ts`** — the clearly labelled read-only overlay preview and pure presentation/error helpers. Reuses `toFlow`/`ParleyCanvasNode`, allows pan/zoom with non-interactive controls, renders a Read only badge, revision heading/metadata/explanation, focuses the heading on open and closes via button or Escape. Escape is handled by a window capture-phase listener while the preview is mounted, so it works regardless of whether focus is on the heading, a React Flow pane/control or elsewhere in the preview. Every React Flow mutation path is disabled and no presence, API or live-editor module is imported. Presentation helpers map revision metadata/version labels and sanitized errors.
- **`apps/web/src/diagrams/history.ts` and `DiagramHistory.tsx`** — pure history reducer/guards/name validation/blocked-capture messages plus the History inspector panel. Shows S9A server-ordered metadata with Refresh and explicit loading/empty/list-error/Retry/refresh-error/preview-error states; inline capture form uses shared `revisionLimits`, name-only POST, duplicate-submit guards (state + in-flight ref), retains typed name and shows inline error on failure, blocks with a clear reason while socket operations/recovery work/Properties draft are unconfirmed, and displays the authoritative returned `sourceVersion` plus author/time on success. Preview requests fetch or reuse immutable detail, and comparison picks two distinct revisions labeled Before → After, renders counts + grouped Added/Removed/Changed rows with Retry on detail failure and scrolls the completed result heading/counts into view inside the scrolling panel; stale list/preview/compare responses are ignored across selection/diagram/account changes. 401 clears cached data, closes preview and calls the shared expiry flow.
- **`apps/web/src/pages/DiagramEditorPage.tsx`** — History becomes the third tab beside Properties and Comments in the existing inspector; all three panels remain mounted with inactive ones `hidden` so no Properties or Comments draft is lost. Preview is an overlay (`absolute inset-0 z-10`) over the still-mounted live canvas, keyed by revision id, with live pointer presence suppressed and live cursor cleared while open, F2 ignored, and scope changes clearing the preview. Opening/switching/closing the preview never unmounts or reconfigures the live canvas/controller/socket, submits operations, changes tabs or discards drafts; normal presence resumes on close. The live controller effect dependencies are unchanged.
- **Isolation:** revision actions are HTTP-only and never touch `LiveDiagramEditor`, the graph document/version, socket writes, receipts, presence state or recovery. Static tests assert no live-graph/socket/PUT/fetch writes in the S9B modules and no API/live-editor import in the preview.

## S9B independent QA

An independent non-browser QA subagent reviewed the integrated S9B working-tree diff against the requirements, S9A routes and tests, and reported **no blockers; 1 should-fix, 5 nits**. It independently ran the 4 focused S9B files (102 tests), the broader diagrams/comments suites (10 files / 192 tests), web typecheck and scoped eslint. Dispositions:

- **F1 (fixed):** a successful capture when the initial revision list had never loaded synthesised a one-item list and swallowed the earlier list error. `history.ts` now keeps `revisions` null and shows loading after such a capture, and `DiagramHistory.tsx` immediately re-requests the full server-ordered list (the stale in-flight list response stays invalidated). Regression tests cover capture after initial failure and the full follow-up list.
- **Cleanup (fixed):** removed a redundant duplicate `expireSession()` call in the preview 401 path, removed the unused `refresh` field from the list request action, removed the unused `revisionAuthorLine` export/test, and wired the existing `previewDismissed` action so closing the overlay clears stale preview request state and returns focus to the History heading.
- **N5 (partly fixed, deliberate remainder):** preview heading focus on revision switch is guaranteed by keying `DiagramRevisionPreview` by revision id (added during integration); the comparison result region now announces updates with `aria-live="polite"`. The preview remains a non-focus-trapping overlay over the still-mounted live editor: it is provably read-only and never mutates the graph, and the live editor realistically requires a conscious decision about whether background controls stay Tab-reachable; recorded as a known issue/decision rather than trapping focus unexpectedly.
- **N6 (kept, deliberate):** History is always mounted with the other inspector panels so drafts and selection survive tab switching; it performs one revision list GET per diagram page view even if the tab is not opened. This matches the keep-mounted draft-preservation design.
- The reviewer verified duplicate-submit/blocked-capture handling, authoritative returned version, overlay/controller/draft isolation, comparison direction/order/field correctness and identical/label-only cases, scope/version validation, stale-response and 401 behavior, and the absence of live-graph writes.

### S9B post-verification fixes

The owner reported three UI defects after the initial implementation and verification:

1. **Escape did not leave the revision preview.** The original handler was attached only to the preview section, so it missed events when focus sat on React Flow or its controls. `DiagramRevisionPreview.tsx` now installs a window capture-phase `keydown` listener while mounted and closes on Escape regardless of focus (ignoring IME composition), removing the listener on unmount; the History panel then restores focus to its heading. A static regression assertion covers the global listener.
2. **Pressing Compare appeared to do nothing.** The comparison itself succeeded and rendered, but the result appeared below the Compare button inside the scrolling History panel, often below the visible area, with no automatic movement. `DiagramHistory.tsx` now holds a ref on the result wrapper and, whenever a comparison result arrives, calls `scrollIntoView({ block: "start" })` so the Before → After heading and counts are brought into view. A static regression assertion covers this wiring.
3. **The right sidebar extended downward with the comparison content.** The editor's desktop grid flex item lacked a definite minimum height and grid row constraint, so the History panel grew to its content height and pushed the sidebar below the viewport instead of scrolling internally. `DiagramEditorPage.tsx` now gives the desktop grid `lg:min-h-0 lg:grid-rows-[minmax(0,1fr)]` and the canvas column `lg:min-h-0`, keeping the right inspector within the viewport height so the History and Comments panels scroll internally; the comparison result auto-scroll happens inside that bounded panel. A static regression assertion covers the grid classes.

After all three fixes, the focused S9B suites passed 4 files / 103 tests, the combined focused S8/S9 suites passed 10 files / 200 tests, and the full suite passed 35 files / 461 tests; `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` all passed.

**Owner confirmation after the final fix.** The owner confirmed the sidebar containment fix works and reported running all tests successfully: "Yes. It is working now. I have ran all the tests and they all work correctly." The owner also supplied a screenshot with that confirmation. The owner did not provide per-command test output for that host run, so the counts above remain the agent-recorded verification; no agent operated a browser. The ledger status stays `IMPLEMENTED_AWAITING_USER_VERIFICATION` until explicit slice acceptance is recorded.

## S9B verification results (this harness)

- Environment: Node 26.13.1, pnpm 12.29.0, PostgreSQL 17 container (`parley-postgres-1`, healthy). The development `parley` database was never touched; only the isolated test database named in root `.env` (`TEST_DATABASE_URL`) was used and truncated.
- Focused S9B suites after all QA and owner-reported fixes: `pnpm test apps/web/src/api/revisions.test.ts apps/web/src/diagrams/revisionComparison.test.ts apps/web/src/diagrams/revisionPresentation.test.ts apps/web/src/diagrams/history.test.ts` — 4 files, 103 tests passed.
- Focused S8/S9 suites on isolated PostgreSQL after all QA and owner-reported fixes: the four comments/revisions API suites plus the six web comments/revisions/comparison/presentation/history suites — 10 files, 200 tests passed.
- Full regression: `pnpm test` — **35 files, 461 tests passed** (up from the 31-file / 358-test S9A baseline), including all realtime, live-editor, comments, revisions, save and real-PostgreSQL integration suites on isolated PostgreSQL.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` all passed. The web build's >500 kB chunk warning is the pre-existing React Flow bundle size; no dependency or lockfile changed in S9B.
- New tests cover: API create/list/detail handling, request bodies, response ordering, strict `unknown` narrowing, malformed/out-of-scope responses, `sourceVersion === document.version`, retryable errors and 401; reducer list/capture/preview/compare state, duplicate-submit guards, blocked-capture messages, failed capture input retention, stale response and scope-change guards, 401 clearing and follow-up full list reload after capture when the list never loaded; presentation labels/errors/read-only copy; comparison direction, deterministic kind-then-id ordering, reordered arrays, added/removed nodes and edges, changed endpoints/labels/positions/types/shapes/colors, shape normalization, absent/empty edge labels, unchanged graphs and label-only changes; and static checks for History tab mounting, preview overlay, live-controller independence, read-only preview restrictions and absence of live-graph/socket/PUT writes in S9B modules.

## Owner verification checklist (ordered)

Prerequisites: PostgreSQL healthy (`pnpm db:up`), `TEST_DATABASE_URL` in root `.env` pointing at a disposable test database (the existing `parley_test` is fine — its name carries the required test marker), and two browser profiles signed in as the workspace owner and a member (the Day 2 disposable shared workspace works; create one disposable diagram for this pass). The S9A terminal steps (12–14) additionally need the development database migration from step 12; the S8 browser steps need nothing new.

### Terminal steps (S8A, still pending)

1. **Apply the S8A development migration if not already applied** (agents never touched the development database), then verify both tables exist:
   ```sh
   pnpm db:migrate
   docker compose exec postgres psql -U parley -d parley -c "SELECT to_regclass('public.diagram_threads') IS NOT NULL AS threads_ready, to_regclass('public.diagram_thread_replies') IS NOT NULL AS replies_ready;"
   ```
   Expect `t | t`.
2. **Run the focused comment suites against the isolated test database** and confirm it is the disposable one before starting:
   ```sh
   pnpm test apps/api/test/comments.integration.test.ts apps/api/test/comments-validation.unit.test.ts
   ```
   Expect 2 files / 27 tests. Record the output; if any test fails, record the failing test name, the assertion and the database name shown in the run header, and stop there.
3. **Full regression and static checks** (after S9B this covers all S8/S9 suites; at the combined checkout 35 files / 461 tests expected):
   ```sh
   pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && git diff --check
   ```
   Expect 35 files / 461 tests and no other failures. On any failure, record the command, the exact failure output and whether the failure is in an S8A/S8B/S9A/S9B suite.

### Browser steps (S8B; disposable shared diagram, owner + member in separate browser profiles)

Comments are HTTP-only by design: one participant's new threads and replies appear for the other **only after pressing the Refresh button** (the circular-arrow button labelled "Refresh comments" next to the Comments heading). Nothing arrives live and nothing polls. In every step below, the diagram's live status and the header "Version N · Updated …" line must stay unchanged by comment actions themselves.

4. **Empty and guidance states.** Open the disposable diagram (`/workspaces/:workspaceId/diagrams/:diagramId`) as the owner. Switch the inspector to Comments (the Comments tab above Properties). Expect "Loading comments…" briefly, then the scope tabs (This element / All threads) with "No discussions in this diagram yet. Select an element to start the first one." on All threads. With nothing selected, This element shows "Select a node or connection on the canvas, then discuss it here."; select two elements (shift-click) and expect "Multiple elements are selected. Select one node or connection to discuss it here." On failure, record the step, the shown text and a DevTools console/network snapshot.
5. **Node thread (owner).** Select one node. Expect the "Discussing: Node · <label>" line, "No discussions on this element yet.", and a New discussion box with a `0 / 2000` counter. Type a question and press Start discussion; while pending the button shows a spinner and is disabled. Expect the thread view to open with your message, the anchor line, author and UTC timestamp. The Version line must be unchanged. Record any error text verbatim.
6. **Edge thread (owner).** Select a connection and repeat. Threads on connections without a label list as "Unlabeled connection". Expect the same states as step 5 with "Connection · <label or Unlabeled connection>".
7. **Draft retention (owner).** In a new composer, type text and press Start discussion with the API stopped (`pnpm dev:api` paused) or record a blocked request in DevTools. Expect the typed text to remain in the box with an inline error ("Unable to reach the server…" for a network failure), and the same after restoring the API and pressing the button again to succeed. Record what was kept and what the error said.
8. **Member finds, replies and resolves (exit gate, part 1).** In the member profile, open the same diagram, open Comments → All threads, press Refresh. The owner's node and connection threads appear with author, time and "No replies". Open the node thread, type a reply, press Reply, and expect it appended with the member's name and timestamp. Press Mark resolved; expect the button to disappear and a Resolved badge to appear. In the owner profile, press Refresh and open the same thread: expect the reply and the Resolved badge there too. The Version line must be unchanged by all of this.
9. **Delete the anchor (exit gate, part 2).** In either profile, delete the thread's node from the canvas (a normal graph edit — the Version line advances once for the deletion). Back in Comments, press Refresh: the thread still appears in All threads, now with a `deleted` chip next to the last known label. Open it: expect "The original element was deleted. The discussion stays visible and open for replies.", the full discussion, a working reply box and no resolve control if already resolved (or a working Mark resolved if not). Post one reply as a final check; expect it to appear.
10. **Persistence after reload (exit gate, part 3).** Reload the page in both profiles, open Comments → All threads (press Refresh if needed): the deleted-anchor thread must still list and open with its opening message, replies and resolution intact. Repeat the read for the other profile.
11. **Resolution and scope sanity.** Confirm there is no reopen control anywhere on a resolved thread, that reply and resolve attempts against another diagram's thread are impossible through the UI (thread ids are never shown or editable), and that logging out returns to login without exposing the discussion; signing back in shows the diagram normally.

**One screenshot request:** the opened removed-anchor thread from step 9 or 10 — showing the last known label, the deleted explanation note, the prior replies and the available reply composer. No other screenshot is needed.

Record on any failure: the step number, the expected versus shown UI state, the exact error text, the browser console output, the failing request's status and payload from the network tab, and whether the diagram Version line changed unexpectedly. A visual fix stays `IMPLEMENTED_AWAITING_USER_VERIFICATION` until re-confirmed.

### Terminal steps (S9A, pending)

12. **Apply the S9A development migration if not already applied** (agents never touched the development database; this also applies any earlier pending migration such as S8A's), then verify the table exists:
    ```sh
    pnpm db:migrate
    docker compose exec postgres psql -U parley -d parley -c "SELECT to_regclass('public.diagram_revisions') IS NOT NULL AS revisions_ready;"
    ```
    Expect `t`.
13. **Run the focused revision suites against the isolated test database** and confirm it is the disposable one before starting:
    ```sh
    pnpm test apps/api/test/revisions.integration.test.ts apps/api/test/revisions-validation.unit.test.ts
    ```
    Expect 2 files / 18 tests. Record the output; if any test fails, record the failing test name, the assertion and the database name shown in the run header, and stop there.
14. **Full regression and static checks** (after step 3 this also covers the S9A suites; at the combined S8B/S9A/S9B checkout 35 files / 461 tests expected):
    ```sh
    pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && git diff --check
    ```

There is no S9A browser step in this slice: revisions are backend-only. S9A stays `IMPLEMENTED_AWAITING_USER_VERIFICATION` until steps 12–14 are reported, exactly as the S8 checks above remain pending.

### Terminal steps (S9B, pending)

15. **Run the focused S9B suites against the isolated test database** (confirm `TEST_DATABASE_URL` is the disposable test database before starting):
    ```sh
    pnpm test apps/web/src/api/revisions.test.ts apps/web/src/diagrams/revisionComparison.test.ts apps/web/src/diagrams/revisionPresentation.test.ts apps/web/src/diagrams/history.test.ts
    ```
    Expect 4 files / 103 tests. Also re-run the focused S8/S9 suites from steps 2 and 13 if they have not already passed at this checkout (combined S8/S9 focused run is 10 files / 200 tests). On any failure, record the command, exact test name, assertion, shown database name and whether it is S8A/S8B/S9A/S9B.
16. **Full regression and static checks at the final checkout** (now includes S9B; 35 files / 461 tests expected):
    ```sh
    pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && git diff --check
    ```
    Record the exact counts and any failure; the build's >500 kB chunk notice is the pre-existing React Flow bundle size.

### Browser steps (S9B; disposable shared diagram, owner + member in separate browser profiles)

Use a disposable diagram with at least two saved revisions and the development database migrated with `0004_long_stature.sql` (step 12). Revision actions are HTTP-only: none of them may change the diagram's Version line, save graph edits, interrupt the Live/Reconnecting status or disturb the other participant's presence. Record the step number, expected versus shown text, exact error text, console output and failing request status/payload on any failure.

17. **Open History and empty/loading/error states.** On the diagram editor, switch the inspector to History (the History button beside Properties and Comments). Expect a brief loading state, then the saved-revision list in server order (oldest first) with name, author, UTC time and source version, or an empty explanation when none exist. Type an unsaved Properties label draft, return to History and confirm the capture form is disabled with a clear wait message explaining that local edits are unconfirmed; discard/revert the draft and confirm capture becomes available. Record the exact wording shown.
18. **Save the Before revision (exit gate, part 1).** With the graph settled, type a name in History and press the save button. While pending the control must be disabled (a second click must not create a duplicate). Expect a success message showing the saved name and the actual server-returned source version, the input cleared, and the new revision appended to the list. Confirm the header Version line did not change.
19. **Make a real diagram edit and save After (exit gate, part 2).** Return to the canvas, make a visible edit (for example rename and move a node, and add or relabel a connection) and wait until it is confirmed. Save a second named revision (After). Expect its source version to be higher than Before and the list to show both in order. Then make one more live edit after saving After so the live graph differs from both saved snapshots.
20. **Blocked capture and failure retention.** Confirm that while a live edit is still pending or unconfirmed (for example pause the API mid-operation or keep the Properties draft dirty), History refuses to save with the clear wait reason. With the API stopped or request blocked, attempt a revision save: expect an inline error, the typed name preserved, and no revision added; restore the API and save successfully. Refresh the list and confirm it matches the server. Optionally let the session expire and confirm History clears cached revisions, closes any preview and returns through the normal login flow.
21. **Read-only preview of each saved revision (exit gate, part 3).** For Before and then After, press Preview. Expect a clearly labeled read-only overlay (`Revision preview: <name>`, Read only badge, saved source version/author/time) showing that saved snapshot — not the later live edit — with pan and zoom working. Attempt to drag, connect, select/delete, focus-edit, press F2, disconnect, or trigger presence; editing and presence must be absent/disabled and F2 must not reach Properties. Close once with Escape and once with Close preview. Each time the overlay closes onto the unchanged live graph with the latest edit still present, the live connection status unchanged, and any typed Properties/Comments drafts intact. Confirm opening/switching/closing previews never changes the Version line.
22. **Deterministic Before → After comparison.** In History, choose Before as Before and After as After, press Compare. Expect the view to scroll the Before → After result heading and counts into view below the Compare button, followed by the Added/Removed/Changed rows: the changed node lists only its changed fields (for example label and position) with human-readable before → after values, and any changed/added/removed connection lists endpoints and changed fields; unchanged elements are absent. Swap the pickers so the direction reverses and confirm added/removed/changed sides swap accordingly. Save two distinct named revisions with no graph edit between them and compare them: expect an identical/no-differences message and zero added/removed/changed counts. Confirm there are no side-by-side canvases, animated overlays, restore, export or download controls, and that selecting the same revision for both sides is prevented.
23. **Return to live graph and drafts.** Type partial unsaved text in Properties and a Comments composer, switch to History, open and close a preview, run a comparison and switch back to Properties/Comments: both drafts must remain exactly as typed. Move the pointer over the live canvas after closing the preview and confirm peer presence updates normally again (own presence resumes), and that the latest live graph and Version line are exactly as left before History actions.

**One screenshot request:** the History panel showing the Before → After comparison result with counts and at least one changed row plus one added/removed row (or the identical message if label-only/identical). Optionally include the read-only preview overlay. No other screenshot is needed.

On any failure: record the step number, expected versus shown state, exact error text, browser console output, failing request status/payload from the network tab, and whether the diagram Version line changed unexpectedly. A fix stays `IMPLEMENTED_AWAITING_USER_VERIFICATION` until re-confirmed. S8 and S9/S9A/S9B stay pending until their respective steps are reported; nothing was marked passed.

## Git handoff

The session began on `main` at `df36039` ("Store discussions on diagram elements" — the committed S8A slice), tracking `origin/main` at `git@github.com-personal:riffsmith/Parley.git`. **Uncommitted S8B and S9A work was already in the tree and is preserved untouched**: modified `apps/api/db/migrations/meta/_journal.json`, `apps/api/src/app.ts`, `apps/api/src/db/schema.ts`, `apps/api/test/test-database.ts`, `apps/web/src/pages/DiagramEditorPage.tsx`, `packages/shared/src/index.ts`, `docs/architecture/api-contracts.md`, `docs/architecture/backend-architecture.md`, `docs/architecture/database-model.md`, `docs/architecture/frontend-architecture.md`, `docs/design/interaction-specifications.md`, `docs/implementation/task-breakdown.md` and the four `docs/handover/*.md` files; untracked S8B files `apps/web/src/api/comments.ts`, `apps/web/src/api/comments.test.ts`, `apps/web/src/diagrams/comments.ts`, `apps/web/src/diagrams/comments.test.ts`, `apps/web/src/diagrams/DiagramComments.tsx`; and untracked S9A migration/backend/test files `apps/api/db/migrations/0004_long_stature.sql`, `apps/api/db/migrations/meta/0004_snapshot.json`, `apps/api/src/revisions/*` (4 files), `apps/api/test/revisions-validation.unit.test.ts`, `apps/api/test/revisions.integration.test.ts`. S9B added 10 new untracked web files (`apps/web/src/api/revisions.ts`, `revisions.test.ts`; `apps/web/src/diagrams/DiagramHistory.tsx`, `DiagramRevisionPreview.tsx`, `history.ts`, `history.test.ts`, `revisionComparison.ts`, `revisionComparison.test.ts`, `revisionPresentation.ts`, `revisionPresentation.test.ts`) and documented/integrated them in already-modified files plus `docs/design/information-architecture.md`. Agents made no staging, commit, push, branch or worktree changes.

**Mixed files — flag for the owner.** Most modified tracked files are mixed across slices: `apps/web/src/pages/DiagramEditorPage.tsx` carries S8B Comments, S9B History/preview and earlier live-editor code; `docs/architecture/frontend-architecture.md`, `docs/design/interaction-specifications.md`, `docs/implementation/task-breakdown.md`, all four `docs/handover/*.md` files and `docs/architecture/api-contracts.md` carry S8B and/or S9A and S9B documentation edits; the remaining API/shared files are S9A. `docs/design/information-architecture.md` is an S9B-only tracked doc edit. Staging the mixed files whole stages the combined slices' edits in those files; splitting them requires owner hunk selection.

**Owner only.** Inspect first; expect exactly the intended paths and an empty staged listing. If staging has changed since this handoff, inspect `git diff --cached -- PATH`.

```sh
git status --short --branch -uall
git diff --name-status
git ls-files --others --exclude-standard
git diff --cached --name-status
git branch -vv
git remote -v
git log --oneline '@{upstream}..HEAD'
git diff --check
```

Option A — one combined S8B+S9A+S9B commit (recommended, matches the mixed tracked files and includes the tracked migration metadata: `0004_long_stature.sql`, `meta/0004_snapshot.json` and `meta/_journal.json`):

```sh
git add -- \
  apps/api/db/migrations/0004_long_stature.sql \
  apps/api/db/migrations/meta/0004_snapshot.json \
  apps/api/db/migrations/meta/_journal.json \
  apps/api/src/app.ts \
  apps/api/src/db/schema.ts \
  apps/api/src/revisions/errors.ts \
  apps/api/src/revisions/routes.ts \
  apps/api/src/revisions/service.ts \
  apps/api/src/revisions/validation.ts \
  apps/api/test/revisions-validation.unit.test.ts \
  apps/api/test/revisions.integration.test.ts \
  apps/api/test/test-database.ts \
  apps/web/src/api/comments.ts \
  apps/web/src/api/comments.test.ts \
  apps/web/src/api/revisions.ts \
  apps/web/src/api/revisions.test.ts \
  apps/web/src/diagrams/DiagramComments.tsx \
  apps/web/src/diagrams/DiagramHistory.tsx \
  apps/web/src/diagrams/DiagramRevisionPreview.tsx \
  apps/web/src/diagrams/comments.ts \
  apps/web/src/diagrams/comments.test.ts \
  apps/web/src/diagrams/history.ts \
  apps/web/src/diagrams/history.test.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/revisionComparison.test.ts \
  apps/web/src/diagrams/revisionPresentation.ts \
  apps/web/src/diagrams/revisionPresentation.test.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  packages/shared/src/index.ts \
  docs/architecture/api-contracts.md \
  docs/architecture/backend-architecture.md \
  docs/architecture/database-model.md \
  docs/architecture/frontend-architecture.md \
  docs/design/information-architecture.md \
  docs/design/interaction-specifications.md \
  docs/implementation/task-breakdown.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md
git commit -m "Discuss diagram elements and save, preview and compare revisions"
```

Option B — separate commits if the owner prefers to split by hunk selection in the mixed files. The S8B-only untracked files are the five comments web files; the S9A-only paths are the migration/backend/shared/test files plus `docs/architecture/backend-architecture.md`, `docs/architecture/database-model.md`; S9B-only tracked/untracked files are the ten revision/history/preview/comparison web files and `docs/design/information-architecture.md`. Split `DiagramEditorPage.tsx` and the mixed docs manually; for a single S9B commit when S8B/S9A are already committed, the message example is "View and compare saved diagram revisions".

Review the staged diff and whitespace before each commit, then push:

```sh
git status --short --branch -uall
git diff --cached --name-status
git diff --cached --check
git diff --cached
git push origin main
```

Never stage `.env`, ignored files, generated `dist/` output, credentials or unrelated owner changes. If anything else uncommitted appears that is neither S8B/S9A nor S9B work listed here, leave it unstaged and record it.
