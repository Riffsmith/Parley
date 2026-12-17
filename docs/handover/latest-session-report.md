# S8A/S8B comments, S9A revisions, S9B history, S10A decision notes and S10B Decisions panel report

The S8/S9 owner acceptance is recorded in the [development handover](development-handover.md) and [task ledger](../implementation/task-breakdown.md): the owner completed the combined S8/S9 checks and confirmed the Escape, comparison-scroll and inspector-containment fixes, so S8A, S8B, S9A, S9B and the parent S8/S9 are ACCEPTED. The owner did not supply per-command terminal output for that run; the agent-reported final baseline remains 35 files / 461 tests. The S8/S9 checklists below are retained as historical reference, not pending work.

The S10A session implemented the decision-note backend only. The current session implements S10B (Decisions inspector panel, revision navigation and the connected review journey); its report, owner checklist and Git handoff are in the [S10B section](#s10b-decisions-panel-and-linked-snapshots-this-session) below. S10A and S10B are `IMPLEMENTED_AWAITING_USER_VERIFICATION`; parent S10 is IN_PROGRESS. No browser was operated, automated or screenshotted in either session.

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

## S10A decision-note backend (this session)

S10A is `IMPLEMENTED_AWAITING_USER_VERIFICATION`; parent S10 is IN_PROGRESS and S10B (Decisions inspector panel, revision navigation and connected review journey) is NOT_STARTED. S8A, S8B, S9A, S9B and the parent S8/S9 are ACCEPTED on the owner's report of the combined checks. No browser was operated, automated or screenshotted; S10A added no frontend code.

### What S10A implemented

- **Shared contract:** `packages/shared/src/index.ts` adds `decisionLimits` (`titleMinLength: 1`, `titleMaxLength: 120`, `explanationMinLength: 1`, `explanationMaxLength: 2000`, `maxDecisionsPerDiagram: 200`), `DecisionAuthor`, `DecisionRevisionReference`, `DiagramDecision`, `CreateDiagramDecisionRequest`, `DiagramDecisionListResponse` and `DiagramDecisionResponse`.
- **Schema and migration:** `apps/api/src/db/schema.ts` adds `diagramDecisions` (camelCase `id, diagramId, createdBy, title, explanation, revisionId, createdAt`) and a unique constraint `diagram_revisions_id_diagram_id_unique` on `diagramRevisions(id, diagram_id)`. Generated migration `apps/api/db/migrations/0005_even_jazinda.sql` (with `meta/0005_snapshot.json` and `meta/_journal.json`) adds `diagram_decisions` with diagram FK cascade, restrictive author FK, trimmed 1–120 title and 1–2000 explanation checks, optional `revision_id`, a diagram list index, and composite FK `diagram_decisions_revision_id_diagram_id_fk` on `(revision_id, diagram_id)` referencing `diagram_revisions(id, diagram_id)` on delete cascade. PostgreSQL requires the referenced unique constraint first, so the migration intentionally emits that constraint before the composite FK. `MATCH SIMPLE` means a null `revision_id` skips the check. `apps/api/test/test-database.ts` truncates `diagram_decisions` between isolated tests.
- **Validation/errors/service/routes:** `apps/api/src/decisions/{errors,validation,service,routes}.ts` adds `DecisionRevisionNotFoundError`, `DecisionLimitError`, a null-prototype validation map mirroring shared `decisionLimits` (drift guard test), `listDiagramDecisions`, `createDiagramDecision` and `registerDecisionRoutes`; `apps/api/src/app.ts` registers the module. Both routes are authenticated, same-origin/JSON enforced by the global guard, and nested under `/api/workspaces/:workspaceId/diagrams/:diagramId/decisions`:
  - `GET` → `200 {decisions: DiagramDecision[]}`, authorized via `findDiagramAccess`, ordered newest first (`created_at` descending, id descending tiebreak), returning only `{id, diagramId, title, explanation, author: {id, displayName}, revision: {id, name, sourceVersion} | null, createdAt}`; no snapshot document is ever selected or embedded.
  - `POST` with `{title, explanation, revisionId?}` → `201 {decision: DiagramDecision}`. Title/explanation are trimmed to 1–120 / 1–2000. `revisionId` omitted or `null` yields `revision: null`; otherwise it must be a UUID of an existing revision of that same diagram. Malformed, unknown and foreign revision ids all return the identical non-disclosing `400 VALIDATION_ERROR` with `fieldErrors.revisionId = "Select a revision from this diagram."`. Creation runs inside `withLockedDiagram`, validates the revision metadata under the lock, counts the 200-per-diagram bound, derives author from the session and timestamp from the database, and inserts only the decision row.
- **Access and non-disclosure:** outsider, nonexistent diagram and mismatched workspace/diagram all receive the identical `404 NOT_FOUND "Diagram not found."` on list and create (including an outsider naming a real revision id). Malformed route UUIDs return `400 VALIDATION_ERROR` with `fieldErrors.workspaceId`/`diagramId = "Enter a valid identifier."`. Unsupported body keys (including author/timestamp/document and `__proto__`) are rejected; non-object bodies get `fieldErrors.form`. Exhausting the bound returns `400 VALIDATION_ERROR` with `fieldErrors.form = "This diagram has reached the maximum of 200 decisions."`.
- **Invariants/scope:** creating a decision row does not update the live diagram document, version, `updated_at`, revision rows/snapshots, operation receipts or socket rooms (no broadcast). There is no detail, update, delete, workflow, assignment, approval/voting, note-comment or realtime decision route. No frontend change was made.
- **Docs:** updated `docs/architecture/api-contracts.md`, `docs/architecture/database-model.md` and `docs/architecture/backend-architecture.md`; recorded S8/S9 ACCEPTED and S10A status in `docs/implementation/task-breakdown.md` and all four handover files.

### Independent QA and verification

- Independent non-browser QA reviewed the actual working-tree diff against the S10A requirements and reported **no blockers**. Its single nit suggested tightening a misleading service comment about the composite FK cascade; that comment was corrected. No file or Git mutations were made by the reviewer.
- Focused suites on isolated `TEST_DATABASE_URL` (`parley_test`): `pnpm test apps/api/test/decisions-validation.unit.test.ts apps/api/test/decisions.integration.test.ts` → **2 files, 27 tests passed** (13 unit + 14 real-PostgreSQL integration). Coverage includes create/list with and without revision links, author/timestamp server derivation and no email, owner/member access, outsider/missing/mismatched 404 identity, unknown/foreign/malformed revision rejection with identical errors, invalid payloads/unsupported keys, newest-first ordering including a same-timestamp id tiebreak, 200-decision bound, persistence after fresh app restart, DB invariance for diagram/version/`updated_at`/revision snapshot/receipts, socket no-broadcast check with control operation, absent mutation routes and global 401/403/content-type/JSON rules.
- Full regression on isolated PostgreSQL: `pnpm test` → **37 files, 488 tests passed**.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` passed after the final comment-only change.
- Migration applied cleanly from a completely empty disposable database (`parley_test_s10a_migration_check_test`, created and dropped separately): 6 migrations applied, `diagram_decisions` and expected constraints/uniques present, both unlinked and linked decision inserts succeeded. The development `parley` database was not touched by agents.

### Owner-host steps

1. Apply the new migration once to the development database (the test harness already applies migrations to the isolated test database):
   ```sh
   pnpm db:migrate
   ```
2. Focused owner-terminal verification command (confirm `TEST_DATABASE_URL` points at the disposable test database; expect 2 files / 27 tests):
   ```sh
   pnpm test apps/api/test/decisions-validation.unit.test.ts apps/api/test/decisions.integration.test.ts
   ```
   If any test fails, record the failing test name, assertion and database name shown in the run header. Full regression/static gate is `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && git diff --check`.
3. **Owner-host focused run reported:** at 15:28:21 the owner ran the command above and supplied the output: `apps/api/test/decisions.integration.test.ts (14 tests) 2069ms` (including the no-broadcast test at 450ms), `apps/api/test/decisions-validation.unit.test.ts (13 tests) 7ms`, **Test Files 2 passed (2)**, **Tests 27 passed (27)**, duration 2.96s (transform 174ms, setup 0ms, import 668ms, tests 2.08s, environment 0ms). No failures occurred. The development-database migration run and explicit S10A acceptance have not been reported; S10A remains `IMPLEMENTED_AWAITING_USER_VERIFICATION`.

### Git handoff

The session began with a clean working tree on `main` at `2fce808` ("Discuss diagram elements and save, preview and compare revisions"), tracking `origin/main` at `git@github.com-personal:riffsmith/Parley.git`. S8/S9 work was already committed; no uncommitted owner work was present. All current working-tree changes are this session's S10A backend/shared/tests and documentation updates. **No files are mixed with unrelated owner work.** New files include the migration SQL/snapshot and the four decisions modules plus two test files; `meta/_journal.json` is modified session metadata. Agents made no staging, commit, push, branch or worktree changes. Do not stage `.env`, ignored files, generated `dist/` output or credentials.

Inspect first (read-only):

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

Owner staging (explicit intended session paths only; includes migration metadata, tests and docs):

```sh
git add -- \
  apps/api/db/migrations/0005_even_jazinda.sql \
  apps/api/db/migrations/meta/0005_snapshot.json \
  apps/api/db/migrations/meta/_journal.json \
  apps/api/src/app.ts \
  apps/api/src/db/schema.ts \
  apps/api/src/decisions/errors.ts \
  apps/api/src/decisions/routes.ts \
  apps/api/src/decisions/service.ts \
  apps/api/src/decisions/validation.ts \
  apps/api/test/decisions-validation.unit.test.ts \
  apps/api/test/decisions.integration.test.ts \
  apps/api/test/test-database.ts \
  packages/shared/src/index.ts \
  docs/architecture/api-contracts.md \
  docs/architecture/backend-architecture.md \
  docs/architecture/database-model.md \
  docs/implementation/task-breakdown.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md
```

Review staged diff and commit/push:

```sh
git status --short --branch -uall
git diff --cached --name-status
git diff --cached --check
git diff --cached
git commit -m "Store diagram decisions and revision links"
git push origin main
```

If any unexpected path appears in `git status`, leave it unstaged and inspect it before committing; never stage `.env`, ignored/generated output or unrelated changes.

## S10B Decisions panel and linked snapshots (this session)

S10B is ACCEPTED: the owner completed the full checklist with owner and member profiles on a disposable shared diagram, reported "Works as expected", and supplied a screenshot of the Decisions panel; the member-profile steps (refresh, read, open the linked snapshot, close with Escape, live graph/version unchanged) were explicitly confirmed. The parent S10 is ACCEPTED and Day 3 (S8–S10) is accepted. S10A is also ACCEPTED: its focused terminal suites passed on the owner host (2 files / 27 tests, recorded above), the development database was verified read-only in this session to already contain `diagram_decisions` with all six migrations applied (no pending development migration), and the S10B browser pass exercised both decision routes end-to-end with real creates and reads. No browser was operated, automated or screenshotted by any agent. No backend, shared-contract, migration, dependency, graph-write or socket change was made; `DiagramHistory.tsx` and `DiagramRevisionPreview.tsx` were not modified.

### What S10B implemented

- **`apps/web/src/api/decisions.ts`** — the same-origin client for the two S10A nested decision routes, built on `api/client.ts`. `listDecisions` GETs with `expectedStatus: 200` and preserves the exact server order (newest first, never sorted); `createDecision` POSTs `{title, explanation}` plus `revisionId` only when a non-empty link is chosen (the key is omitted otherwise, never sent as `null`/undefined) with `expectedStatus: 201`. Every response is narrowed from `unknown`: UUID ids, decision `diagramId` equal to the requested diagram (so one diagram's response can never enter another diagram's panel), trimmed-length bounds from `decisionLimits`, author `{id, displayName}`, revision `null | {id, name, sourceVersion}` with extra keys dropped, parseable `createdAt`. Create enforces echo checks (trimmed title/explanation; revision id matches the request or is null when none was requested), so a response can never clear or save the wrong draft.
- **`apps/web/src/diagrams/decisions.ts`** — the pure state module: `decisionsScopeKey`, `createDecisionsRequestGuard` (generations with `invalidate`), the `DecisionsState`/`DecisionsAction` reducer mirroring `history.ts` (token-guarded list/revision/preview transitions, drafts locked while pending, `createSucceeded` bumping `listToken`, prepending only when the list is loaded and keeping it unloaded with `listLoading` otherwise, `createFailed` retaining all three drafts verbatim, `previewDismissed`, `cleared`), plus `decisionTitleError`/`decisionExplanationError` (shared limits), `upsertDecision` (prepend when absent, replace in place, never reorders) and the sanitized error mappings (`fieldErrors.revisionId` first for creates).
- **`apps/web/src/diagrams/DiagramDecisions.tsx`** — the panel: header with `Refresh decisions` (re-reads both the decisions list and the selector list), the record form (title, explanation, counters, optional Linked revision `<select>` from the same diagram's S9A revision metadata fetched only while the tab is visible and once per scope, with Retry, leaving the form fully usable unlinked when that list fails), the server-ordered `Recorded decisions` list (title, plain-text explanation, author/time, linked rows with `Open snapshot` + revision name/source version, unlinked rows with `No revision link`), loading/empty/load-failure+Retry/refresh-failure states, and row-level preview loading/error states.
- **`apps/web/src/pages/DiagramEditorPage.tsx`** — Decisions becomes the fourth inspector tab; the tab group gains `flex-wrap` (QA SF-1) and all four panels stay mounted with inactive ones `hidden`. The panel receives the shared `previewingRevisionId`/`onPreviewChange` preview wiring and `visible={inspectorTab === "decisions"}`.

### Behavior highlights

- **Linked snapshot navigation:** Open snapshot fetches the exact saved revision through the existing S9A `getRevision` route and calls the page's shared `onPreviewChange`, so the existing read-only `DiagramRevisionPreview` overlay (the single viewer) shows that snapshot — not the live graph, not a second viewer. Re-opening the open snapshot is a no-op; opening a different one closes the older overlay while loading (History's pattern). Closing returns focus to the Decisions heading; Escape/Close/containment/presence suppression are unchanged.
- **Draft retention and rejected revisions:** a failed submit keeps title, explanation AND the selected revision verbatim, showing the server's `fieldErrors.revisionId` message inline — a rejected link is never silently saved as unlinked. Field errors appear only after typing (QA N-1); the submit button blocks invalid drafts regardless.
- **Scope and isolation:** request generations + scope keys ignore stale responses; 401 clears all panel state and routes through `AuthContext.expireSession`; scope changes invalidate in-flight work. Decisions are HTTP-only (mount read + explicit Refresh + create responses; no polling or socket delivery) and never touch the live editor, graph version, operations, receipts, presence or recovery. Recording a decision is deliberately not blocked while local graph work is unconfirmed (a decision never reads or writes graph state, like Comments). `keepDeletionInInspector` keeps Backspace/Delete inside the form fields.

### Independent QA (S10B)

An independent non-browser QA subagent reviewed the integrated working-tree diff against the exit gate and reported **no blockers: 1 should-fix, 4 nits, 5 observations**. Dispositions: SF-1 (four-tab overflow risk in the fixed 15rem inspector column) fixed with `flex-wrap` and an explicit owner browser check below; N-1 (immediate red validation on the untouched composer) fixed — field errors show only after input; N-2 (older preview staying open while a new snapshot loads) fixed to match History; N-3 (refresh-failure Retry affordance) kept as-is, matching the accepted Comments pattern where the re-enabled Refresh button is the retry; N-4 (selector refetching on every visibility toggle) fixed with a loaded-guard (once per scope). O-1/O-2/O-3 are pre-existing shared patterns (History's pending ref, first-field-error mapping, unbounded `displayName` as in `api/revisions.ts`); O-4 (handover pending) was this close-out; O-5 is the recorded project-wide no-DOM-testing-library limitation (component wiring covered by static assertions + the owner browser pass). QA independently ran the focused decisions+history suites (3 files / 71 tests), the full web suite (23 files / 362 tests), web typecheck, eslint and prettier — all passing.

### Skills applied (recorded per session instructions)

`frontend-design` shaped the copy and restraint decisions: active-voice `Record decision` CTA, the empty state as an invitation to act, error text that states the fix, live counters, and reuse of the established inspector visual language instead of a new design. `react-flow-skill` + `references/accessibility.md` were consulted for the preview boundary: the read-only preview component is untouched, focus returns to the opener panel on close, and hidden panels stay out of the tab order. No Karpathy skill is installed in `.agents/skills/` (only `frontend-design` and `react-flow-skill`); noted and skipped.

### Verification results (this harness)

- Focused suites: `pnpm test apps/web/src/api/decisions.test.ts apps/web/src/diagrams/decisions.test.ts` → 2 files, 49 tests; with `apps/web/src/diagrams/history.test.ts` → 3 files, 71 tests.
- Full regression: `pnpm test` → **39 files, 537 tests passed** (up from the 37-file / 488-test S10A baseline), including all realtime, live-editor, comments, revisions, decisions, save and real-PostgreSQL integration suites on the isolated `TEST_DATABASE_URL` (`parley_test`).
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` all passed, re-run after the QA remediations. The web build's >500 kB chunk notice is the pre-existing React Flow bundle size.

### Owner verification checklist (ordered)

Prerequisites: PostgreSQL healthy (`pnpm db:up`), `TEST_DATABASE_URL` in root `.env` pointing at the disposable test database (`parley_test` on this machine), two browser profiles signed in as the workspace owner and a member (the Day 2 disposable shared workspace works; create one disposable diagram for this pass).

1. **Verify the development migration (no action expected).** The S10B session verified read-only that `diagram_decisions` already exists in the development database. Confirm on your host:
   ```sh
   docker compose exec postgres psql -U parley -d parley -c "SELECT to_regclass('public.diagram_decisions') IS NOT NULL AS decisions_ready, to_regclass('public.diagram_revisions') IS NOT NULL AS revisions_ready;"
   ```
   Expect `t | t`. Only if it returns `f` for decisions, run `pnpm db:migrate` once and re-check.
2. **Focused terminal checks.** Confirm `TEST_DATABASE_URL` points at the disposable test database, then:
   ```sh
   pnpm test apps/api/test/decisions-validation.unit.test.ts apps/api/test/decisions.integration.test.ts
   ```
   Expect 2 files / 27 tests (the S10A check you already ran; re-run only if the checkout changed). Then the S10B frontend suites:
   ```sh
   pnpm test apps/web/src/api/decisions.test.ts apps/web/src/diagrams/decisions.test.ts
   ```
   Expect 2 files / 49 tests.
3. **Full gate.**
   ```sh
   pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && git diff --check
   ```
   Expect 39 files / 537 tests and no other failures. On any failure, record the command, exact output and the failing suite.
4. **Open Decisions and its empty state (owner profile, disposable shared diagram).** Open the diagram editor and press the Decisions tab beside Properties/Comments/History. Expect a brief "Loading decisions…", then "No decisions recorded yet. Use the form above to record the first one." With the form untouched, no red field errors appear. The header "Version N · Updated …" line and live status must be unchanged by opening the panel.
5. **Record an unlinked note (exit gate, part 1).** Type a title and explanation and press Record decision. While pending the button shows a spinner and is disabled (a second click must not duplicate). Expect the form to clear, `Recorded "<title>".` to appear, and the note at the top of the Recorded decisions list with author/time and "No revision link". The Version line must be unchanged.
6. **Save a revision and record a linked note (exit gate, part 2).** In History, save a named revision (e.g. "Before rework"), make one visible live edit, then in Decisions choose that revision in Linked revision (optional) and record a second note. Expect its row to show the revision name with "Version N" and an Open snapshot action. Record the exact wording shown.
7. **Rejected revision keeps the link (failed-submit draft retention).** With the API stopped (`pnpm dev:api` paused) or a request blocked in DevTools, record a third note with a revision selected. Expect an inline error ("Unable to reach the server…" for a network failure), the title, explanation AND the selected revision all still in the form, and no new row. Restore the API and submit again to succeed. Then, to see the documented field error, send a request with a tampered `revisionId` in DevTools (optional): expect exactly "Select a revision from this diagram." with the form still filled — never a silent unlinked save.
8. **Member reads and opens the linked snapshot (exit gate, part 3).** In the member profile, open the same diagram, press Refresh decisions. Both notes appear with the owner's name and time. Press Open snapshot on the linked note: expect the read-only overlay (`Revision preview: <name>`, Read only badge, saved version/author/time) showing THAT saved snapshot — not the later live edit — with pan/zoom working and editing absent. Close it with Escape once (focus should return to the Decisions heading) and once with Close preview. The live graph, Version line and live status must be unchanged throughout, and any Properties/Comments drafts must survive.
9. **Panels still work (regression).** In either profile, confirm Properties edits, a Comments thread and the History capture/preview/comparison still behave exactly as accepted after using Decisions; switch tabs with a typed Properties label and a Comments draft present and confirm both survive; confirm Backspace/Delete while typing in the Decisions form never deletes a selected canvas element.
10. **Containment check (QA SF-1).** At a typical desktop width (~1280px), confirm all four inspector tabs (Properties, Comments, History, Decisions) are fully visible inside the right column — the group may wrap to a second row, but nothing may overflow the column or the viewport.

**One screenshot request:** the Decisions panel showing both recorded notes — the linked one with its revision name/source version and Open snapshot action, and the unlinked one with "No revision link" (step 8's open preview overlay is welcome in the same or a second image if trivial, but only one screenshot is required).

On any failure: record the step number, expected versus shown UI state, exact error text, browser console output, the failing request's status/payload from the network tab, and whether the diagram Version line changed unexpectedly. A visual fix stays `IMPLEMENTED_AWAITING_USER_VERIFICATION` until re-confirmed.

### Owner acceptance (recorded)

The owner completed the checklist above and reported **"Works as expected"** with a screenshot of the Decisions panel showing: the four inspector tabs wrapping fully inside the bounded right column (the SF-1 containment fix confirmed), the record form with counters and the optional linked-revision selector, and the `Recorded decisions` list with unlinked notes (e.g. "Move database / Visibility test", "Hallen") and a note linked to an older revision — "Before firewall change · Version 91" against a live diagram at Version 131 — with its `Open snapshot` action. When asked to confirm the scope, the owner explicitly answered that the full checklist passed, including the member-profile steps (refresh in the second profile, reading the decisions, opening the linked snapshot, closing it with Escape, live graph/version unchanged). The acceptance is based on the owner's report and screenshot; no agent operated a browser. S10B, S10A, the parent S10 and Day 3 (S8–S10) are therefore ACCEPTED. One cosmetic observation recorded for future polish (no fix requested): the `Open snapshot` label wraps to two lines beside a long revision reference inside the narrow bounded row.

### Git handoff

The session began with a clean working tree on `main` at `8dfbcbe` ("Store diagram decisions and revision links", the committed S10A slice), tracking `origin/main` at `git@github.com-personal:riffsmith/Parley.git`. No stash entries existed and nothing was uncommitted, so every changed path in this session is S10B work: five new files (`apps/web/src/api/decisions.ts`, `apps/web/src/api/decisions.test.ts`, `apps/web/src/diagrams/decisions.ts`, `apps/web/src/diagrams/decisions.test.ts`, `apps/web/src/diagrams/DiagramDecisions.tsx`) and one modified file (`apps/web/src/pages/DiagramEditorPage.tsx`) plus documentation. **No files are mixed with unrelated owner work.** Agents made no staging, commit, push, branch or worktree changes. Do not stage `.env`, ignored files, generated `dist/` output or credentials.

Inspect first (read-only):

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

Owner staging (explicit intended session paths only):

```sh
git add -- \
  apps/web/src/api/decisions.ts \
  apps/web/src/api/decisions.test.ts \
  apps/web/src/diagrams/decisions.ts \
  apps/web/src/diagrams/decisions.test.ts \
  apps/web/src/diagrams/DiagramDecisions.tsx \
  apps/web/src/pages/DiagramEditorPage.tsx \
  docs/architecture/frontend-architecture.md \
  docs/design/interaction-specifications.md \
  docs/implementation/task-breakdown.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md
```

Review staged diff and commit/push:

```sh
git status --short --branch -uall
git diff --cached --name-status
git diff --cached --check
git diff --cached
git commit -m "Record decisions and open linked revisions"
git push origin main
```

If any unexpected path appears in `git status`, leave it unstaged and inspect it before committing; never stage `.env`, ignored/generated output or unrelated changes.

## S11 review-flow rehearsal preparation

Status: `IMPLEMENTED_AWAITING_USER_VERIFICATION`. S11 was authorised to fix confirmed issues that would interrupt the school demo and to provide one short rehearsal checklist. S12 delivery setup and sample-diagram creation were not started, no demo data was written, and Day 4 is not complete. No browser was operated, automated or screenshotted; the owner is the only browser operator.

### Review boundaries and findings

Runtime subagent delegation was unavailable in this harness: the spawn tool rejected the project role names and exposed no code-review agent (only web research). The orchestrator kept the three intended read-only review boundaries and performed them directly; this is recorded as a review limit, not independent QA. A separate non-browser QA pass could not be delegated.

1. **Editor layout and focus.** `DiagramEditorPage.tsx` keeps the desktop grid height-constrained (`lg:grid-rows-[minmax(0,1fr)]`, `lg:min-h-0`, inspector column `lg:h-full`), so History/Comments/Decisions scroll inside the bounded 15rem column and Properties stays compact. All four panels remain mounted with inactive ones `hidden`, so drafts survive switching; F2 returns to Properties; `keepDeletionInInspector` keeps Backspace/Delete in fields. `DiagramRevisionPreview.tsx` disables drag/connect/select/focus/delete, focuses its heading, closes on capture-phase Escape from any focused element, and the opener panel returns focus to its heading (History and Decisions both guard on their own preview state). No demo blocker confirmed. The recorded cosmetic issue was confirmed: the Decisions linked row used a non-wrapping `flex items-center gap-2` row, so a long revision reference squeezed `Open snapshot` onto two lines. Fixed.
2. **Review-flow regressions.** The accepted flow paths are intact: Comments has explicit Refresh and server-response updates only; History capture, read-only preview and pure Before → After comparison by stable element ID; `resolveCommentThread` returns the full thread with replies; Decisions linked snapshots reuse the single page preview and explicit Refresh re-reads both lists; reload re-reads threads, revisions and decisions. No demo blocker confirmed. Rehearsal notes (not defects): on a fresh profile Comments opens on "This element" with no selection, so select the element or choose "All threads" before refreshing; the Decisions revision selector reads once per scope while visible, so press its Refresh if a revision saved later is missing. Low accessibility note not fixed: switching inspector tabs away from the opener panel while the preview is open makes Escape close to a hidden heading, so focus falls back to the document; a future small slice can route focus to the visible panel.
3. **Verification gaps.** No DOM testing library exists, so component layout and spacing are covered by static assertions plus the owner browser pass, matching the project limitation. The pre-existing Vite >500 kB chunk warning has no measured demo impact and was not chased. No backend, shared-contract, migration, dependency, protocol or graph-write change was needed.

### Fixes

- **`apps/web/src/diagrams/DiagramDecisions.tsx`** — linked-decision row changed to `flex flex-wrap items-center gap-x-2 gap-y-1`; the `Open snapshot` button gained `shrink-0 whitespace-nowrap`; the revision reference span gained `min-w-0 break-words`; the `Open` badge gained `shrink-0`. The action stays on one line, the reference wraps without clipping, and the inspector keeps its narrow width.
- **`apps/web/src/diagrams/DiagramComments.tsx`** — the initial load error is wrapped in `mt-2` so it matches the loading line's top spacing instead of sitting flush under the panel heading.
- **Tests:** one focused static regression assertion added in each of `apps/web/src/diagrams/decisions.test.ts` (linked-row wrap class names) and `apps/web/src/diagrams/comments.test.ts` (spaced initial-error wrapper). Focused run: 2 files / 64 tests (39 comments + 25 decisions).

### Skills applied

`frontend-design` shaped both fixes: keep the primary action label intact and legible, let secondary text yield space inside a narrow column, and remove uneven spacing so the error state matches the loading state. `react-flow-skill` and `references/accessibility.md` were re-read for the preview boundary (read-only elements not selectable/focusable, hidden panels out of tab order, focus return); no canvas, preview or keyboard change was required. No Karpathy skill is installed (only `frontend-design` and `react-flow-skill`); noted and skipped.

### Verification results (this harness)

- `pnpm typecheck` — passed.
- `pnpm lint` — passed.
- `pnpm format:check` — first run flagged `docs/implementation/task-breakdown.md` table alignment; fixed with Prettier, then passed after the final edits.
- `pnpm test` — passed **39 files / 539 tests**, including the real-PostgreSQL and WebSocket integration suites on the isolated `TEST_DATABASE_URL` database `parley_test` (up from 537 tests; the 2 new static assertions).
- `pnpm build` — passed (the pre-existing React Flow >500 kB chunk notice remains).
- `git diff --check` — passed.
- Could not check: rendered wrapping/spacing in a browser (owner-only policy), and the owner's two-profile rehearsal below has not been run by any agent.

### Ordered two-profile browser rehearsal

Prerequisites: PostgreSQL healthy, development database already migrated; run `pnpm dev:api` and `pnpm dev:web` as separate commands; two browser profiles signed in as the workspace owner and a member; one disposable shared workspace and diagram. Use existing stencils only.

1. **Owner profile — build Before and open a discussion.** Open the disposable diagram. Place a Server node and set its label to `Load balancer`; place two more Servers labeled `Old checkout` and `Healthy checkout`. Connect `Load balancer` → `Old checkout`. Wait until the live status confirms the edits (Saved, no pending/unconfirmed banner). In History, save a revision named `Before`; expect `Saved "Before" at version N.` in the list. In Comments, select the `Load balancer` node (not the edge), stay on `This element` or choose `All threads`, type a short question and press `Start discussion`. Expect the thread on the load balancer.
2. **Member profile — reply and change the route.** Open the same diagram in the member profile and wait for the live diagram to connect. Select `Load balancer`, open Comments, press `Refresh comments`, open the thread and press `Reply`. Select the old route edge (`Load balancer` → `Old checkout`) and press Delete; wait for it to disappear. Drag from the `Load balancer` handle to `Healthy checkout` to add the new route; wait for the live status to confirm Saved. In the owner profile, expect the removed edge and new edge to appear live without reload, then a confirmed Saved status.
3. **Owner profile — save After, compare, resolve, decide.** In History, wait for confirmed edits, save a revision named `After`, then choose Before = `Before`, After = `After` and press `Compare`. Expect `Before → After` with Added 1 / Removed 1 / Changed 0: one removed connection (the old route) and one added connection (the new route). In Comments, press `Refresh comments` if needed, open the thread and press `Mark resolved`; expect the Resolved badge with the member's reply still visible. In Decisions, press Refresh once if the selector is already open from earlier so `After` appears in `Linked revision`; record a title and explanation linked to `After`. In the member profile, open Decisions, press Refresh decisions, confirm the note appears, press `Open snapshot`, expect the read-only `Revision preview: After` overlay, then close it with Escape once (focus returns to the Decisions heading; live graph and Version line unchanged). Reload the page and verify the graph (new route only), the resolved thread, both revisions and the decision persist.
4. **Targeted layout check (changed row).** In Decisions, record or view a decision linked to a revision with a long name (for example a 120-character `After ...` name). Expect `Open snapshot` on one line, the revision reference wrapping inside the row without clipping or widening the inspector, no horizontal scrollbar, and all four inspector tabs still inside the narrow column.

Report pass/fail for each step. Supply only a screenshot that shows a visible problem, or one screenshot of the Decisions linked row with the long revision name to confirm the layout fix. Do not claim an agent ran any check.

### Git handoff

Session began with a clean working tree on `main` at `0b09326` tracking `origin/main` at `git@github.com-personal:riffsmith/Parley.git`; no stash and no uncommitted S10B or owner work existed. Session files are four web source/test files and five documentation files; there are no mixed pre-existing or owner files, and no generated or ignored paths should be staged.

Inspect first (read-only):

```sh
git status --short --branch -uall
git diff --name-status
git ls-files --others --exclude-standard
git diff --cached --name-status
git branch -vv
git remote -v
git log --oneline '@{upstream}..HEAD'
git stash list
git diff --check
```

Owner staging (explicit intended session paths only):

```sh
git add -- \
  apps/web/src/diagrams/DiagramDecisions.tsx \
  apps/web/src/diagrams/DiagramComments.tsx \
  apps/web/src/diagrams/decisions.test.ts \
  apps/web/src/diagrams/comments.test.ts \
  docs/implementation/task-breakdown.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md
```

Review staged diff and commit/push:

```sh
git status --short --branch -uall
git diff --cached --name-status
git diff --cached --check
git diff --cached
git commit -m "Keep decision snapshot actions legible and align comment error spacing"
git push origin main
```

If any unexpected path appears in `git status`, leave it unstaged and inspect it before committing; never stage `.env`, ignored/generated output or unrelated changes.

## S12 local school demo packaging and verification

Status: S12 (including S12-A and S12-B) is `IMPLEMENTED_AWAITING_USER_VERIFICATION`. S11 and S11-A remain `IMPLEMENTED_AWAITING_USER_VERIFICATION`; Day 4 (S11–S12) is not complete. The owner will run the combined S11/S12 checks below. No browser was operated, automated or screenshotted by any agent; no acceptance was marked on the owner's behalf.

### Delegation, skills and boundaries

Runtime subagent delegation was unavailable in this harness: `spawn_agents` rejected the project role names (`backend-engineer`, `frontend-engineer`, `qa-reviewer`) and only the `researcher-web` agent is exposed. The orchestrator kept the three intended boundaries directly — (1) local setup and smoke verification, (2) sample diagrams and demo instructions, (3) acceptance-checklist review — and records that this is a review limit, not independent QA. The applicable repo skills were read and applied: `frontend-design` for sample legibility, labels and restrained copy, and `react-flow-skill` entry guidance for the verified canvas interactions (palette placement, drag, connect, delete, properties, pan/zoom, read-only preview). No Karpathy skill is installed in `.agents/skills/` (only `frontend-design` and `react-flow-skill`); noted and skipped.

### What S12 delivered (docs only; no application code)

- **Fresh-checkout runbook:** updated `README.md` local setup and rewrote `docs/implementation/demonstration-plan.md` as the complete runbook: prerequisites (Node ≥24, pnpm 12.20+ within major 12, Docker/Compose, ports), local `.env` from the template without real credentials, `pnpm install`, `pnpm db:up`, one-time disposable `parley_test` creation, `pnpm db:migrate`, separate `pnpm dev:api` / `pnpm dev:web`, URL and ready signs. It distinguishes the persistent demo/development `parley` database from the disposable `parley_test` database that integration tests migrate and truncate.
- **Two sample recipes (existing palette only; no seeder/importer/template):** because no safe committed sample mechanism exists, the runbook gives short owner-driven recipes:
  1. **Checkout Timeout Review:** `Server` nodes `Load balancer`, `Old checkout`, `Healthy checkout` laid out left to right; one connection `Load balancer` → `Old checkout`; discussion anchored to the `Load balancer` node; the change removes that connection and connects `Load balancer` → `Healthy checkout`.
  2. **How Parley works:** `Rectangle` `Browser / user profiles` → `Rectangle` `React + React Flow editor` → `API service` `Fastify API` → `Database` `PostgreSQL`; connections labeled `HTTP / WebSocket` (editor → API) and `SQL` (API → database), optional `browser` on the first link, and a `Text` note that presence is temporary while graph changes and review records persist.
- **Spoken demo and fallback:** short two-minute script and an owner-prepared completed-fixture fallback (`Checkout Timeout Review — completed backup`) showing the resolved load balancer thread, Before → After comparison (Added 1 / Removed 1 / Changed 0) and linked decision. It states that comments/decisions are HTTP-only (Refresh required) and does not assume clone, restore, instant comment sync or live decision delivery.
- **No scope expansion:** no hosting, new feature, schema, migration, dependency, protocol, stencil, seeder, importer, template system or unrelated bug fix.

### Verification results (agent, this harness)

- Environment: Node 26.13.1, pnpm 12.29.0, Docker 29.10.2 / Compose 5.8.1, PostgreSQL 17 container `parley-postgres-1` healthy. The owner's development `parley` database and running servers on 127.0.0.1:3001 and 5173 were not touched.
- Fresh empty disposable database check: created `parley_s12_smoke_test`, ran `DATABASE_URL=.../parley_s12_smoke_test pnpm db:migrate` → `Database migrations applied`; verified `diagram_decisions`, `diagram_operation_receipts`, `diagram_revisions`, `diagram_thread_replies`, `diagram_threads`, `diagrams`, `sessions`, `users`, `workspace_memberships`, `workspaces` present; dropped the database afterwards.
- Documented launch smoke on alternate ports with that disposable database (`API_PORT=3101 pnpm --filter @parley/api dev`; `API_PORT=3101 pnpm --filter @parley/web exec vite --port 5183 --strictPort`): API log printed `Parley API listening at http://127.0.0.1:3101`; `curl -fsS http://127.0.0.1:3101/api/health` → `{"status":"ok"}`; Vite printed `Local: http://127.0.0.1:5183/` and served `<title>Parley</title>`; proxied `curl -fsS http://127.0.0.1:5183/api/health` → `{"status":"ok"}`. Both processes were stopped after the check.
- `pnpm install --frozen-lockfile` — passed.
- `pnpm typecheck` — passed.
- `pnpm lint` — passed.
- `pnpm format:check` — passed after formatting the new runbook with Prettier.
- `pnpm test` — **39 files / 539 tests passed** on isolated `TEST_DATABASE_URL` (`parley_test`), including real-PostgreSQL integration, WebSocket realtime and authenticated review-flow suites (`realtime.integration.test.ts` 17, `live-editor.integration.test.ts` 3, `realtime-client.integration.test.ts` 2, `comments.integration.test.ts` 15, `revisions.integration.test.ts` 12, `decisions.integration.test.ts` 14, `diagrams-save.integration.test.ts` 16).
- `pnpm build` — passed; the pre-existing React Flow >500 kB chunk notice remains (601.45 kB JS chunk).
- `git diff --check` — passed.
- Could not check: browser interaction, rendered wrapping/spacing, screenshots and the owner's two-profile rehearsal/fallback (owner-only browser policy).

### One combined S11/S12 owner acceptance checklist

Run this single pass at the final checkout; it covers S11 and S12 together, so no checks are repeated elsewhere.

1. **Fresh-checkout setup and terminal regression.** Follow the [demo runbook](../implementation/demonstration-plan.md) from `pnpm install --frozen-lockfile` through `.env`, `pnpm db:up`, one-time `parley_test` creation, `pnpm db:migrate`, and separate `pnpm dev:api` / `pnpm dev:web`. Confirm the ready signs and `http://127.0.0.1:5173`. Then run the full terminal regression once in a fresh terminal:

   ```sh
   pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && git diff --check
   ```

   Expected: all commands succeed; `pnpm test` reports **39 files / 539 tests passed** on `parley_test`; the build shows only the pre-existing >500 kB React Flow chunk notice. Agent results from S12 already recorded 39/539 with typecheck, lint, format, build and diff check passing on isolated resources; this owner run is the acceptance evidence. On failure capture the exact command, exit code, full failing output/test name, the database name shown by the test harness, and the failing suite name.

2. **Two-profile review journey on the disposable Checkout Timeout Review diagram.** In separate owner and member browser profiles on the shared workspace: in the owner profile confirm the load balancer, Old checkout and Healthy checkout are placed and `Load balancer` → `Old checkout` is connected; wait until Saved after edits settle, then in History save a revision named `Before`; in Comments with `Load balancer` selected post the discussion. In the member profile press **Refresh comments**, open the load balancer thread and reply. In the member profile delete the `Load balancer` → `Old checkout` connection and connect `Load balancer` → `Healthy checkout`; confirm the owner profile sees the change live and reaches Saved without reload. In the owner profile wait for Saved, save revision `After`, then compare `Before` → `After`: expect Added 1 / Removed 1 / Changed 0 (one removed connection, one added connection). Resolve the load balancer thread and record a decision linked to `After` (press Decisions Refresh first if the selector is stale). In the member profile press **Refresh decisions**, confirm the decision appears, press **Open snapshot**, confirm the read-only `Revision preview: After` shows the exact saved snapshot, close it with Escape, and confirm the live graph and Version line were unchanged by the review actions. Reload both profiles and confirm the graph (new route only), resolved thread, both revisions and the linked decision persist. On failure capture the step, expected versus shown state, exact error text, browser console output, the failing request's status/payload, and whether the Version line changed unexpectedly.

3. **S11 polish and architecture sample legibility.** For the Comments initial-load error, in **one profile only** open DevTools → Network → request blocking, block the pattern `*threads*`, and reload the diagram page. Expect the initial Comments error alert to have the same top spacing as the loading line (not flush under the Comments heading) and to show a working **Retry** link; the other profile is unaffected because blocking is per-browser/profile. Remove the block and press **Retry** to recover. For the long revision reference, in History save a revision with a long name (for example up to 120 characters), then in Decisions record or view a decision linked to it: expect `Open snapshot` to stay on one line and the revision reference to wrap inside the narrow inspector without clipping or widening it or adding horizontal scroll. Open the **How Parley works** diagram and confirm all node and edge labels are readable at demo size (zoom to fit if needed). Also rehearse the short spoken demo and, as needed, the completed-fixture fallback in the runbook. Request screenshots only when they help verify the visual result or a failure: one screenshot of the Decisions linked row with the long revision reference (confirming `Open snapshot` and wrapping), and screenshots of any visible failure; otherwise report pass/fail per step in text. On failure capture the step, shown text/UI, console/network details.

### Git handoff (combined S11 and S12)

S11 is still uncommitted at the time of this report. The session began and ended on `main` at `0b09326` tracking `origin/main` at `git@github.com-personal:riffsmith/Parley.git`, with 0 commits ahead and 0 behind upstream, no stash, and no untracked files. The working tree contains S11 code/test/doc changes plus S12 documentation changes; the ledger and four handover files contain both S11 and S12 edits, so they are mixed S11/S12 files and cannot be split without hunk-level staging. All changed paths are intended session/owner work; no unrelated owner files are present. Agents made no staging, commit, push, branch or worktree changes. Do not stage `.env`, ignored files, generated `dist/` output or credentials.

Read-only inspection:

```sh
git status --short --branch -uall
git diff --name-status
git ls-files --others --exclude-standard
git diff --cached --name-status
git branch -vv
git remote -v
git log --oneline '@{upstream}..HEAD'
git stash list
git diff --check
```

Owner staging (combined S11 + S12 intended paths only; S12 adds no new files):

```sh
git add -- \
  apps/web/src/diagrams/DiagramDecisions.tsx \
  apps/web/src/diagrams/DiagramComments.tsx \
  apps/web/src/diagrams/decisions.test.ts \
  apps/web/src/diagrams/comments.test.ts \
  README.md \
  docs/implementation/demonstration-plan.md \
  docs/implementation/task-breakdown.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md
```

Review staged diff and commit/push (suggested short plain-English message):

```sh
git status --short --branch -uall
git diff --cached --name-status
git diff --cached --check
git diff --cached
git commit -m "Document local setup and the Parley school demo"
git push origin main
```

If any unexpected path appears in `git status`, leave it unstaged and inspect it before committing; never stage `.env`, ignored/generated output or unrelated changes.

## Post-MVP corner-drag node resizing

Status: **`IMPLEMENTED_AWAITING_USER_VERIFICATION`**. This post-MVP session implements corner-drag node resizing only, after owner acceptance of S11/S12. It does not add custom colors, expand the palette or reopen Day 4.

### What changed

- **Narrow contract:** `DiagramNode` gains optional canonical `size: { width, height }`, with shared default 160×56 and bounds 96–2,000 wide and 44–2,000 high. Legacy documents and revision snapshots without `size` stay valid and render at the existing default size. `node.patch` also accepts `position` and `size` changes. One completed resize sends one geometry-only patch; omitted fields (such as a simultaneous label edit) are preserved. Validation exists in the API service/operation layer, web document guard, realtime parser/model and revision snapshot parser. No database migration or dependency was needed because geometry stays in the existing JSONB document.
- **Editable canvas:** `apps/web/src/diagrams/nodeResize.ts` holds pure geometry bounds, default size and the single resize intent. `ParleyCanvasNode.tsx` uses the installed React Flow `NodeResizeControl` on the four corners only. Handles are subtle, appear on hover or selection, use the matching diagonal cursors and avoid the mid-side connection handles. Controls exist only through `NodeResizeContext`, provided by `DiagramEditorPage.tsx` when `canEdit` is true and no revision preview is open. Read-only previews use the same renderer without the provider, so they render saved sizes but no handles. Geometry uses flow coordinates under zoom and pan; drag preview is local and commits once on drag end through the existing live/local save path. Device, shape and Text boxes resize while icon and font sizes stay fixed; labels wrap and clip inside the box.
- **History and comparison:** revision previews render saved node sizes. `revisionComparison.ts` reports `Size` as part of the existing comparison (after position) and normalizes absent legacy size to 160×56 instead of adding another comparison system.
- **Tests added:** API validation/operation and save/live integration tests; web document, resize geometry, live editor convergence and label-edit preservation tests; realtime parser tests; revision API snapshot size tests; comparison tests; and a static wiring test proving read-only previews have no resize provider.

### Verification results (agent)

- Initial Git state: `main` at `c1d3569`, clean, tracking `origin/main` (`origin` = `git@github.com-personal:riffsmith/Parley.git`). No agent staged, committed, pushed, branched or changed remotes.
- Focused tests: 8 files / 137 tests passed, including real-PostgreSQL `diagrams-save.integration.test.ts` (17), `live-editor.integration.test.ts` (4), and the web realtime/document/resize/comparison suites.
- Full gate: `pnpm typecheck` passed; `pnpm lint` passed; `pnpm format:check` passed; `pnpm test` passed **40 files / 559 tests** on isolated `parley_test`; `pnpm build` passed (only the pre-existing >500 kB React Flow chunk notice); `git diff --check` passed.
- **Review limit:** runtime subagent delegation was unavailable in this harness (spawn rejected the canvas/interaction and document/realtime contract reviewer role names; only `researcher-web` is exposed), so the orchestrator performed the read-only reviews directly. No independent QA subagent reviewed the integrated diff. `frontend-design` and `react-flow-skill` guidance was consulted; no Karpathy skill is installed.
- **Not checked:** no browser was operated, automated or screenshotted. Browser acceptance remains pending for the owner.

### Owner Firefox checklist

Use a disposable diagram and the running local app (or `pnpm dev`). Expected result is described in each step; if a step differs, record the step number, expected versus actual behavior, and any browser console error.

1. **Corner resize and visuals:** Select and hover device, shape and Text nodes. Expect subtle corner handles and the matching diagonal resize cursor at each corner. Zoom in and out and pan the canvas, then drag from bottom-right and top-left corners. Expect the opposite corner to stay fixed, the box to resize in diagram coordinates, the label to wrap or clip cleanly, and the icon/font size not to scale. Legacy nodes should start at the existing default size.
2. **No interaction conflicts:** Drag from a node's left or right connection handle to another node and confirm connections still create and delete normally. Drag the node body and empty canvas to confirm node movement and panning still work. Open a revision preview and confirm nodes render their saved sizes with no resize handles. If the editor shows live editing unavailable, confirm resize handles are hidden.
3. **Live convergence and reload:** In two signed-in browser profiles viewing the same diagram, resize a node in one profile and watch it update in the other without reload. Edit a label in the second profile around the same time, then confirm both the label and resize persist after live updates settle and after reloading both profiles.
4. **History:** Save a revision before resizing, then resize the node. Compare the old revision with the current diagram and expect the changed node to report a Size change. Open the revision captured before the resize and confirm the node renders at its old size in the read-only preview. Reload and reopen the revision to confirm it still renders that size.

### Git handoff (owner only)

Agents made no Git changes. Review the working tree with read-only commands:

```sh
git status --short --branch -uall
git diff --stat
git log -3 --oneline
```

Stage only the intended session files with explicit paths:

```sh
git add \
  packages/shared/src/index.ts \
  apps/api/src/diagrams/operations.ts \
  apps/api/src/diagrams/validation.ts \
  apps/api/test/diagram-document.unit.test.ts \
  apps/api/test/diagrams-save.integration.test.ts \
  apps/api/test/live-editor.integration.test.ts \
  apps/web/src/api/revisions.ts \
  apps/web/src/api/revisions.test.ts \
  apps/web/src/diagrams/ParleyCanvasNode.tsx \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/document.test.ts \
  apps/web/src/diagrams/liveEditor.test.ts \
  apps/web/src/diagrams/nodeResize.ts \
  apps/web/src/diagrams/nodeResizeContext.ts \
  apps/web/src/diagrams/nodeResize.test.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/revisionComparison.test.ts \
  apps/web/src/diagrams/stencils.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/client.test.ts \
  apps/web/src/realtime/messages.ts \
  apps/web/src/realtime/model.ts \
  apps/web/src/styles/index.css \
  docs/architecture/api-contracts.md \
  docs/architecture/diagram-document.md \
  docs/architecture/frontend-architecture.md \
  docs/architecture/realtime-protocol.md \
  docs/decisions/diagram-persistence.md \
  docs/implementation/task-breakdown.md \
  docs/handover/development-handover.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/handover/known-issues.md
```

Review the staged diff, then commit and push on the actual branch and remote:

```sh
git status --short --branch -uall
git diff --cached --name-status
git diff --cached --check
git diff --cached
git commit -m "Resize diagram nodes from their corners"
git push origin main
```

If any unexpected path appears in `git status`, leave it unstaged and inspect it before committing; never stage `.env`, ignored/generated output or unrelated changes. The change requires no database migration.
