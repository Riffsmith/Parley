# Diagram deletion

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This session adds permanent diagram deletion end to end on top of the uncommitted workspace/diagram renaming work, which is preserved. No workspace deletion, member removal, restore/trash or report changes were made.

## Policy and implementation

- **Authorization and scope:** `DELETE /api/workspaces/:workspaceId/diagrams/:diagramId` is authenticated and workspace-owner-only. Members receive `403 FORBIDDEN`; outsiders, missing diagrams and mismatched workspace/diagram pairs keep the identical non-disclosing `404 NOT_FOUND`; repeat deletion returns 404. Unauthenticated requests get 401 and existing origin/JSON guards apply (DELETE sends `content-type: application/json` with an empty JSON object).
- **Atomic cascade:** the server takes the existing `withLockedDiagram` row lock, rechecks access, and deletes inside one transaction. Verified foreign keys already cascade from `diagrams` to `diagram_operation_receipts`, `diagram_threads`, `diagram_thread_replies` (through the thread), `diagram_revisions`, and `diagram_decisions` (direct and composite revision links); no migration was added and no manual deletes run outside the transaction. The workspace, its memberships and sibling diagrams with their dependents stay unchanged. A racing edit either commits before deletion or is rejected after it and cannot recreate the diagram.
- **Realtime and client state:** the existing single-process in-memory hub runs the delete in the diagram room, then `evictDiagram` removes the room and sends connected clients a terminal error frame `{type:"error", opId:null, error:{code:"DELETED", message:"Diagram no longer available."}}` before closing sockets with code 4404 (`REALTIME_DIAGRAM_DELETED_CLOSE_CODE`). Shared realtime error codes and web parsers accept `DELETED`; reconnect logic treats deletion and 4404 as non-transient; `LiveDiagramEditor` clears drafts, local edit state and `saved=false`, rejects pending operations, and never schedules a reconnect (no Saved state for uncommitted edits). The editor route renders a clear `Diagram no longer available` state with a `Back to workspace` link for live deletion and for an already-missing diagram GET 404. Cross-process behavior is not claimed. A failed delete transaction skips eviction and leaves the room, records and UI list intact.
- **UI:** `DiagramsSection` adds one owner-only `Delete diagram` action per diagram row (role policy `canDeleteDiagram`). `DeleteDiagramDialog` is a native modal naming the diagram and stating that its drawing, discussions, revisions and decision notes will be permanently deleted; Cancel receives default focus, Escape works, focus returns to the trigger (or the workspace heading if the row is gone), duplicate submits are blocked, and failure keeps the dialog/input and list unchanged. Success removes the row without reload. The workspace detail page passes the role; the old editor URL shows the unavailable state instead of a blank editor.
- **Review limit:** no subagent spawn tool was exposed; read-only tracing, implementation review and QA were direct orchestrator work, not independent. No browser was opened, operated or screenshotted.

## Verification actually run

- Focused new suites passed 2 files / 13 tests: `apps/api/test/diagram-deletion.integration.test.ts` (4 tests: owner success on a populated diagram with a thread, reply, revision and revision-linked decision; sibling/workspace/member preservation; authorization/non-disclosure; repeat deletion; active realtime clients receiving `DELETED` + 4404 and no reconnect; edit/delete race; failed-delete trigger keeping room, projection and data intact) and `apps/web/src/components/deleteDiagram.test.ts` (9 tests: owner policy, DELETE 204/error parsing, dialog markup/focus/duplicate/failure behavior, owner-only row action and member/legacy register, `DELETED` parser and non-transient reconnect, live-editor terminal cleanup/no reconnect, unavailable route copy and workspace link).
- Full gate run on disposable database `parley_delete_test_1797702348` (created with `CREATE DATABASE`, migrated by the test helper, and dropped afterward): `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` (**59 files / 838 tests**; prior baseline 57 / 825 plus 13 new), `pnpm build` (existing >500 kB chunk notice only) and `git diff --check` all passed.
- Not checked: rendered dialog visuals, pointer/keyboard browser behavior, two-profile browser flow, and actual browser rendering of the unavailable state (owner-only browser policy; no browser was operated).

## Numbered Firefox acceptance steps (disposable workspace, owner, regular member, two open profiles)

Use a disposable workspace with an owner account, a regular member account, and two open browser profiles signed in as those accounts. Prepare a diagram with a thread reply, a named revision and a decision linked to a revision, plus at least one sibling diagram with its own records.

1. **Owner — action visibility:** as the owner, open `/workspaces/<workspaceId>`. Confirm each diagram row shows one `Delete diagram` action. As the regular member in the second profile, open the same workspace and confirm no `Delete diagram` action appears.
2. **Cancel:** click `Delete diagram` on one diagram. Confirm the dialog names the diagram and states that its drawing, discussions, revisions and decision notes will be permanently deleted, and that `Cancel` has focus. Press Escape (then repeat with Cancel): confirm nothing is deleted, focus returns to the row action, and the list is unchanged.
3. **Second profile editor open:** open the target diagram's editor in the second profile and leave it open. In the owner profile, confirm deletion of that target diagram.
4. **Confirmed deletion:** click `Delete diagram` in the owner profile and confirm. Confirm the dialog closes, the row disappears from the owner's list without a page reload, focus moves sensibly (to the workspace heading when the row is gone), and double-clicking/Enter during the request does not submit twice.
5. **Open editor eviction:** watch the second profile's already-open editor. Confirm it promptly leaves the editable state, shows `Diagram no longer available`, offers `Back to workspace`, does not show `Saved` for uncommitted work, and does not loop on reconnect. Follow the link back to the workspace and confirm the deleted diagram is absent.
6. **Old URL:** open the deleted diagram's old `/workspaces/<workspaceId>/diagrams/<diagramId>` URL in a fresh tab. Confirm it shows the `Diagram no longer available` state with the workspace link, not a blank editor.
7. **Sibling preservation:** confirm the sibling diagram and its records remain in the list and open with graph, discussion thread/reply, revisions and linked decision intact. Confirm the workspace and members are unchanged.
8. **Repeat and failure behavior:** repeat the delete request/direct URL for the already-deleted diagram and confirm it is gone with a 404. With a dialog open, stop the API or go offline and submit: confirm an error is shown, the diagram stays in the list, the dialog stays open with its message, and no client eviction occurs. Restore the API and cancel/retry as appropriate.
9. **Direct authorization checks (optional):** as the regular member, issue the DELETE request directly and confirm `403 FORBIDDEN` with no deletion; as an outsider, confirm the same `404 NOT_FOUND` envelope as a missing or mismatched workspace/diagram pair.

## Pending rename acceptance

The preceding workspace and diagram renaming work remains `IMPLEMENTED_AWAITING_USER_VERIFICATION`; its numbered Firefox checklist, changed files and Git handoff are preserved unchanged in the [previous session report](#previous-session-workspace-and-diagram-renaming) below, and it is not re-verified here.

## Changed paths and Git handoff (delete session)

Delete-only files changed or added:

- `apps/api/src/app.ts`
- `apps/api/src/realtime/protocol.ts`
- `apps/api/src/realtime/rooms.ts`
- `apps/api/test/diagram-deletion.integration.test.ts` (new)
- `apps/web/src/components/DeleteDiagramDialog.tsx` (new)
- `apps/web/src/components/deleteDiagram.test.ts` (new)
- `apps/web/src/components/DiagramsSection.tsx`
- `apps/web/src/diagrams/liveEditor.ts`
- `apps/web/src/diagrams/livePresentation.ts`
- `apps/web/src/realtime/client.ts`
- `apps/web/src/realtime/messages.ts`
- `apps/web/src/realtime/reconnect.ts`

Files that mix pre-existing uncommitted rename changes with this delete work (do not stage wholesale for a delete-only commit):

- `packages/shared/src/index.ts`
- `apps/api/src/diagrams/routes.ts`
- `apps/api/src/diagrams/service.ts`
- `apps/web/src/api/diagrams.ts`
- `apps/web/src/pages/DiagramEditorPage.tsx`
- `apps/web/src/pages/WorkspaceDetailPage.tsx`
- `apps/web/src/workspaces/WorkspaceContext.tsx`
- `apps/web/src/workspaces/presentation.ts`
- `docs/handover/development-handover.md`, `project-status.md`, `known-issues.md`, `latest-session-report.md`

Rename-only uncommitted paths preserved untouched: `apps/api/src/workspaces/routes.ts`, `apps/api/src/workspaces/service.ts`, `apps/web/src/api/workspaces.ts`, `apps/web/src/pages/workspaceDetail.test.ts`, and untracked `apps/api/test/renaming.integration.test.ts`, `apps/web/src/components/RenameDialog.tsx`, `apps/web/src/components/rename.test.ts`.

Nothing was staged, committed or pushed. Because many mixed files contain both rename and delete edits in overlapping regions, a delete-only commit would require hunk-level staging (`git add -p` / `git add -i`) on every mixed file. The safe non-interactive option is one combined rename + delete commit with explicit paths:

```sh
git status --short
git diff --stat
git add -- \
  packages/shared/src/index.ts \
  apps/api/src/app.ts \
  apps/api/src/diagrams/routes.ts \
  apps/api/src/diagrams/service.ts \
  apps/api/src/realtime/protocol.ts \
  apps/api/src/realtime/rooms.ts \
  apps/api/src/workspaces/routes.ts \
  apps/api/src/workspaces/service.ts \
  apps/api/test/diagram-deletion.integration.test.ts \
  apps/api/test/renaming.integration.test.ts \
  apps/web/src/api/diagrams.ts \
  apps/web/src/api/workspaces.ts \
  apps/web/src/components/DeleteDiagramDialog.tsx \
  apps/web/src/components/DiagramsSection.tsx \
  apps/web/src/components/RenameDialog.tsx \
  apps/web/src/components/deleteDiagram.test.ts \
  apps/web/src/components/rename.test.ts \
  apps/web/src/diagrams/liveEditor.ts \
  apps/web/src/diagrams/livePresentation.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/pages/WorkspaceDetailPage.tsx \
  apps/web/src/pages/workspaceDetail.test.ts \
  apps/web/src/realtime/client.ts \
  apps/web/src/realtime/messages.ts \
  apps/web/src/realtime/reconnect.ts \
  apps/web/src/workspaces/WorkspaceContext.tsx \
  apps/web/src/workspaces/presentation.ts \
  docs/handover/development-handover.md \
  docs/handover/project-status.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md
git diff --cached --check
git commit -m "Add workspace/diagram renaming and diagram deletion"
git push
```

---

# Previous session: workspace and diagram renaming

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This session adds workspace and diagram renaming only, end to end. It does not add deletion, member removal or report changes. The worktree was clean on `main` at `6a1c161` (`Started project report creation`) at session start; only the files listed below were changed by this session.

## Policy and implementation

- **Authorization policy:** the repository defines no separate role for managing diagram metadata (members can create diagrams and edit documents, while only workspace owners add members). For this pass, both workspace and diagram renaming are **workspace-owner-only**. The server enforces this on every PATCH: members receive `403 FORBIDDEN` with `Only the workspace owner can perform this action.`; outsiders, missing resources and mismatched workspace/diagram pairs keep the existing identical `404 NOT_FOUND`. Unauthenticated requests keep `401 UNAUTHENTICATED` and the existing origin/JSON guards apply.
- **Validation and no-op:** both PATCH routes reuse the existing create-time name validators (trim surrounding whitespace, reject empty/whitespace-only and non-string names, 120-character maximum). Submitting the same normalized name returns 200 without writing, so `updatedAt` and version stay unchanged.
- **In-place metadata:** workspace rename updates only `name` and `updatedAt`; diagram rename updates only `name` and `updatedAt` inside the shared locked-diagram transaction. IDs, URLs, membership, JSONB graph document, version, operation receipts, comments, revision snapshots and decision links stay unchanged. No migration was needed.
- **UI:** `apps/web/src/components/RenameDialog.tsx` is one shared native modal dialog. It prefills the current name, selects it on open, submits on Enter, cancels on Escape/Cancel, blocks duplicate submits while pending, retains typed input on failure, maps field/form errors and restores focus. The workspace detail header shows a discreet secondary `Rename workspace` action for owners only; the editor's `Document details` disclosure shows `Rename diagram` for owners only. The initiating client updates the workspace header, sidebar/context list and editor header without a reload; the diagram list shows the new name when the workspace page renders/fetches. The editor route key stays id-based, and the rename handler changes only the displayed name/timestamp, so the mounted canvas and live connection are not remounted or restarted and pending edits are not discarded.
- **Second client:** names are HTTP metadata only. An already-open second client does not receive the new name until it reloads or refetches; no realtime protocol message was added for names. This is documented in [known issues](known-issues.md).
- **Review limit:** no subagent spawn tool was exposed in this harness, so the read-only route/auth/validation/UI/editor review and final integration review were performed directly by the orchestrator, not independently. No browser was opened or operated and no screenshots were taken.

## Verification actually run

- Focused new suites: `apps/api/test/renaming.integration.test.ts` (8 tests) and `apps/web/src/components/rename.test.ts` (9 tests) passed (2 files / 17 tests). The API suite covers successful workspace and diagram persistence, whitespace normalization, same-name no-op with unchanged `updatedAt`, validation failures, unauthorized member/outsider/mismatched/unauthenticated requests, and preservation of graph document, version, comment thread, revision snapshot and linked decision after diagram rename. The web suite covers owner-only policy helpers, dialog prefill/keyboard/duplicate-submit/failure-retention/focus wiring, owner-only actions, editor canvas/route-key preservation, in-place context updates and PATCH API parsing.
- Full gate run once after the final edits: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` (**57 files / 825 tests**), `pnpm build` (existing >500 kB chunk-size notice only) and `git diff --check` all passed. Integration tests used the repository's configured test database through `TEST_DATABASE_URL`; no development database was intentionally modified.
- Not checked: rendered dialog visuals, pointer/keyboard browser interaction, real two-profile browser behavior and responsive layout (owner-only browser policy).

## Numbered Firefox acceptance steps (owner + regular member)

Use a disposable workspace owned by the owner and a second account added as a regular member. Sign in to both profiles.

1. **Owner — workspace rename entry point:** open the owned workspace at `/workspaces/<workspaceId>`. Confirm a discreet `Rename workspace` button appears beside the workspace heading. Confirm the regular member sees the same workspace without that button.
2. **Owner — prefill, validation and cancel:** click `Rename workspace`. Confirm the dialog opens with the current name prefilled and selected. Clear the field and press Enter: confirm the validation error appears and the dialog stays open. Type a temporary value, press Escape (and repeat with Cancel): confirm the dialog closes without changing the name and focus returns to `Rename workspace`.
3. **Owner — workspace save and in-place UI update:** open the dialog again, enter a new name with leading/trailing spaces (for example `  Renamed Network  `), and press Enter. Confirm the dialog closes, the workspace heading shows the trimmed new name, the sidebar/navigation entry updates without a reload, and the URL still contains the original workspace ID. Navigate to `/workspaces`: confirm the dashboard list shows the new name without a reload. Reload the page and revisit the original `/workspaces/<workspaceId>` URL: confirm the new name persists.
4. **Owner — same-name no-op and diagram rename entry point:** open a diagram in that workspace at the original `/workspaces/<workspaceId>/diagrams/<diagramId>` URL. Open `Document details`; confirm the current diagram name appears and an owner-only `Rename diagram` button is present. Confirm the regular member's editor `Document details` does not show `Rename diagram`.
5. **Owner — diagram dialog behavior:** click `Rename diagram`; confirm the current name is prefilled. Try an empty name and confirm the error and retained dialog. Confirm Enter saves, Escape/Cancel dismisses, and focus returns to the opener. Rename to a new name with surrounding spaces; confirm the trimmed name updates in both the editor heading and `Document details` without a reload, and the URL still has the original diagram ID. Optionally submit the same name again with spaces and confirm no error and no visible change.
6. **Owner — editor continuity:** before renaming, select a node or connection and note the canvas zoom/pan and live status. Rename the diagram while the editor is open (ideally with a node move or add just committed/queued). Confirm the canvas does not remount, reconnect or refit, the live status stays connected/saved, selection and graph content remain, and any pending edit is not discarded.
7. **Owner — retained data and list update:** open `History`, `Comments` and `Decisions` before and after the rename. Confirm the diagram list at `/workspaces/<workspaceId>` shows the new name, and that comments, the named revision, the linked decision, graph nodes/edges and version/details remain intact. Reload the diagram and confirm the new name and all retained records persist.
8. **Second open editor / second client:** keep the regular member's editor open on the diagram while the owner renames it. Confirm the member's already-open editor header keeps the old name (names are HTTP-only and need a refresh); reload the member editor and confirm the new diagram name appears with the same graph. Also keep a second client open on the workspace list/navigation while the owner renames the workspace; confirm it updates only after refresh/reload (or a new fetch), not in place. Do not expect a realtime name event.
9. **Failure handling:** with the owner's Rename dialog open, stop the API server or switch the browser offline, type a changed name and submit. Confirm the error is shown, the dialog stays open, the typed value remains in the field and repeated clicks/Enter do not double-submit. Restore the API/network, submit again, and confirm the name saves. If possible, test a direct `PATCH /api/workspaces/<id>` and `PATCH /api/workspaces/<id>/diagrams/<diagramId>` as the regular member: confirm `403 FORBIDDEN` and no name change.
10. **Role restrictions:** as the regular member, confirm neither `Rename workspace` nor `Rename diagram` appears anywhere in the UI, including the dashboard, workspace detail and editor. Confirm the member can still open/edit diagrams and add comments as before.

## Changed files and Git handoff

All changes are uncommitted in the current worktree; nothing was staged, committed or pushed. Pre-existing owner/unrelated changes, if any, remain untouched. Changed files for this session:

- `packages/shared/src/index.ts`
- `apps/api/src/workspaces/service.ts`
- `apps/api/src/workspaces/routes.ts`
- `apps/api/src/diagrams/service.ts`
- `apps/api/src/diagrams/routes.ts`
- `apps/api/test/renaming.integration.test.ts` (new)
- `apps/web/src/api/workspaces.ts`
- `apps/web/src/api/diagrams.ts`
- `apps/web/src/workspaces/WorkspaceContext.tsx`
- `apps/web/src/workspaces/presentation.ts`
- `apps/web/src/components/RenameDialog.tsx` (new)
- `apps/web/src/components/rename.test.ts` (new)
- `apps/web/src/pages/WorkspaceDetailPage.tsx`
- `apps/web/src/pages/DiagramEditorPage.tsx`
- `apps/web/src/pages/workspaceDetail.test.ts`
- `docs/handover/development-handover.md`
- `docs/handover/latest-session-report.md`
- `docs/handover/known-issues.md`
- `docs/handover/project-status.md`

Branch/remote inspection (read-only):

```sh
git branch --show-current
git remote -v
git status --short
git diff --stat
```

Optional explicit staging, commit and push commands for the owner (not run by the agent; replace branch/remote only if inspection shows different values):

```sh
git add packages/shared/src/index.ts apps/api/src/workspaces/service.ts apps/api/src/workspaces/routes.ts apps/api/src/diagrams/service.ts apps/api/src/diagrams/routes.ts apps/api/test/renaming.integration.test.ts apps/web/src/api/workspaces.ts apps/web/src/api/diagrams.ts apps/web/src/workspaces/WorkspaceContext.tsx apps/web/src/workspaces/presentation.ts apps/web/src/components/RenameDialog.tsx apps/web/src/components/rename.test.ts apps/web/src/pages/WorkspaceDetailPage.tsx apps/web/src/pages/DiagramEditorPage.tsx apps/web/src/pages/workspaceDetail.test.ts docs/handover/development-handover.md docs/handover/latest-session-report.md docs/handover/known-issues.md docs/handover/project-status.md
git commit -m "Allow workspace owners to rename workspaces and diagrams"
git push origin main
```

---

# Queue and Worker stencils and the Asynchronous order processing demo

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This session started with a clean `main` at `f314bce` (`Add manual bend points to diagram connections`), aligned with `origin/main`. The bend-point slice recorded in the previous handover is committed in `f314bce`; there were no uncommitted bend-point files at session start or end. Basic shapes, corner rounding, connection arrowheads, fill, connection sides and blank shape labels are also committed on `main`. Manual routes and the bend-point renderer/validation paths were not changed in this session.

## Implementation and reviews

- **Stencils and picker:** `apps/web/src/diagrams/stencils.ts` adds `queue` (`Queue`, ordered-list glyph `ListOrdered`) and `worker` (`Worker`, processor-chip glyph `Cpu`) using the existing `lucide-react` dependency. `palette.ts` appends them to Services & data after Server, API service and Database. Each has a distinct glyph, default label equal to its name, and the existing picker grouping, focus, keyboard, insertion, placement and node-limit behavior. Renaming sends only `node.patch` label changes, so the persisted type and glyph survive. Resize, custom border, selection and existing connections reuse the shared stencil rendering.
- **Contract and readers:** `packages/shared/src/index.ts` adds `queue` and `worker` to `DiagramNodeType`. The API save/operation validator, web document guard, HTTP diagram response parser, realtime frame parser/reducer and revision comparison type labels accept and name both types together. Unknown, wrong-case (`Queue`, `Worker`) and near-match values stay rejected at every layer. Existing documents and revision snapshots without the new types stay valid and unchanged. The types travel through the existing JSONB document, Save and live operation paths; no migration, dependency, template system, new edge type, queue execution, infrastructure integration or second write path was added. Older running clients reject unknown node types, so both signed-in profiles must reload onto the same build before either profile inserts a Queue or Worker node.
- **Finished demo recipe:** no seeder, template or copy feature exists. The runbook now contains the exact `Asynchronous order processing` placement, labels, target-arrowhead setup, Text note and comment presentation beat for the owner to assemble once in Firefox. No fixture was created and the development database was not touched.
- **Reviews actually run:** no subagent spawn tool was exposed in this environment, so no independent subagent reviews ran. The orchestrator performed the read-only stencil/design review, the read-only contract/realtime review and the post-integration QA directly; this is not independent QA. No browser was opened, operated or automated, and UI visuals/interactions remain unverified.

## Verification

- Focused unit/parser tests: **8 files / 204 tests** passed (`palette`, `stencils`, `document`, web `api/diagrams`, web `api/revisions`, `realtime/client`, `revisionComparison`, API `diagram-document.unit`), covering both new stencils and icons, picker order/counts, rename-round-trip, save/reload shape, live frame parsing, revision snapshot parsing, comparison type labels and near-match rejection.
- PostgreSQL integration on disposable `parley_queue_worker_test_1797624632` (created and dropped): **3 files / 59 tests** passed (`diagrams-save` 26, `live-editor` 13, `revisions` 20), including save/reload and edit preservation for Queue and Worker, two-editor create/connect/rename sync, and Before/After snapshots kept unchanged after later edits.
- Full gate on fresh disposable `parley_queue_worker_full_test_1797624793` (created and dropped; development `parley` database and existing `parley_test` untouched): `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` **55 files / 808 tests** (baseline from the bend-point handoff: 55 files / 794 tests), `pnpm build` (existing >500 kB chunk-size notice only) and `git diff --check` passed.

## Owner Firefox pass

Reload both signed-in browser profiles onto the same current build before inserting Queue or Worker. Use a disposable workspace/diagram; no agent has operated the browser.

1. Assemble `Asynchronous order processing` from the recipe in the [demo runbook](../implementation/demonstration-plan.md#finished-demo--asynchronous-order-processing): Client `Storefront` → API service `Orders API` (`Submit order`) → Queue `Order jobs` (`Enqueue job`) → Worker `Order processor` (`Deliver job`) → Database `Orders DB` (`Write order record`), left to right with End arrowheads, no bend points, plus the Text note `The API accepts the order. The worker processes it separately.` below the row.
2. Confirm both new glyphs are distinct and visible in the picker and canvas, and that both signed-in profiles show the Queue and Worker nodes after the shared document syncs.
3. Rename one new node in Properties (for example `Order jobs` → `Order backlog`) and wait for Saved. Confirm the Queue glyph/type text and the four links remain intact in both profiles.
4. Reload both profiles. Confirm the renamed node keeps its `queue` identity and glyph, all four labeled arrow connections remain attached, the Text note persists, and the diagram reports Saved.
5. Presentation beat: select `Order jobs`, pin the comment `What happens if the worker falls behind?`, move the node and reload; confirm the thread stays attached to the node by its stable ID. In the second profile press Refresh comments to show the same question attached. If anything differs, report the step and share a screenshot.

## Git handoff

Branch: `main`. Remote: `origin` = `git@github.com-personal:riffsmith/Parley.git`. Starting and ending HEAD is `f314bce`, aligned with `origin/main`; the worktree was clean at session start and the index is empty. All **29** modified paths below are this session's intentional changes (28 from the stencil/demo work plus the README product and setup rewrite); there are no new files, no mixed pre-existing/owner uncommitted files, and no generated, credential or environment files. The bend-point files are already committed in `f314bce` and must not be staged again. **Do not** stage `.env`, ignored files or `apps/web/dist/` output.

```sh
git status --short --branch
git diff --check
git diff -- \
  README.md \
  apps/api/src/diagrams/validation.ts \
  apps/web/src/api/diagrams.ts \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/palette.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/stencils.ts \
  apps/web/src/realtime/messages.ts \
  packages/shared/src/index.ts
git add -- \
  README.md \
  apps/api/src/diagrams/validation.ts \
  apps/api/test/diagram-document.unit.test.ts \
  apps/api/test/diagrams-save.integration.test.ts \
  apps/api/test/live-editor.integration.test.ts \
  apps/api/test/revisions.integration.test.ts \
  apps/web/src/api/diagrams.test.ts \
  apps/web/src/api/diagrams.ts \
  apps/web/src/api/revisions.test.ts \
  apps/web/src/diagrams/document.test.ts \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/palette.test.ts \
  apps/web/src/diagrams/palette.ts \
  apps/web/src/diagrams/revisionComparison.test.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/stencils.test.ts \
  apps/web/src/diagrams/stencils.ts \
  apps/web/src/realtime/client.test.ts \
  apps/web/src/realtime/messages.ts \
  docs/architecture/diagram-document.md \
  docs/design/design-system.md \
  docs/design/interaction-specifications.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/implementation/demonstration-plan.md \
  docs/implementation/task-breakdown.md \
  packages/shared/src/index.ts
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "Add queue and worker stencils and the asynchronous order demo"
git push origin main
```
