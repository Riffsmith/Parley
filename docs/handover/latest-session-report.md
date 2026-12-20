# Remove Member from Workspace

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This session started with a clean `main` at `2c80648` (`Allow workspace owners to delete workspaces permanently`) and adds member removal only. No ownership transfer, self-service Leave Workspace, account deletion, schema migration, dependency or `report/` change was made. Earlier workspace/diagram renaming, diagram deletion, workspace deletion and older deferred items were preserved untouched.

## Policy and implementation

- **Route and authorization:** `DELETE /api/workspaces/:id/members/:userId` is authenticated, exact-origin/JSON guarded and workspace-owner-only, returning `204` with an empty body. Regular members get `403 FORBIDDEN` (`Only the workspace owner can perform this action.`). The owner cannot remove themselves or be removed, including through a direct API request: targeting the owner returns `403 FORBIDDEN` (`The workspace owner cannot be removed.`). Missing or inaccessible workspaces (including outsiders and ordinary members of another workspace) keep the identical non-disclosing `404 NOT_FOUND` (`Workspace not found.`). An unknown user, a user outside that workspace and an already-removed member all return `404 NOT_FOUND` (`Member not found.`). Malformed `id`/`userId` return `400 VALIDATION_ERROR` with `fieldErrors`; unauthenticated requests return `401`; bad origin/invalid JSON follow existing global rules.
- **Data preservation:** only the scoped `workspace_memberships` row is deleted. The user account, sessions, workspace, diagrams, operation receipts, comment threads/replies, revisions, decision notes and their author attribution, plus memberships in other workspaces, stay intact. Restrictive author foreign keys already preserve historical authorship. A removed member can be added again through the existing owner add-member flow; the new membership is independent and gives fresh access without reviving old sockets or discarding/replaying old edits.
- **Locking and ordering:** `removeWorkspaceMember` runs one transaction that locks the workspace row `FOR UPDATE`, locks every diagram row in that workspace `FOR UPDATE` in ascending `diagrams.id` order, then deletes the scoped membership row and returns the workspace diagram ids. This matches the existing workspace-before-diagram order used by workspace deletion, serializes with diagram creation's `FOR SHARE` workspace lock and with every locked diagram write (`withLockedDiagram`: diagram row lock then membership re-check). An edit that acquires the diagram lock first commits before revocation and can appear in the room; an edit that wakes after the removal commits sees the membership missing at its locked re-check and fails with the non-disclosing not-found response without writing, broadcasting or receipting. Removal waits for in-progress locked writes before committing; no workspace↔diagram lock cycle is introduced. HTTP reads/writes for workspace, diagram, comment, revision and decision routes all authorize from workspace membership, so after commit the removed member gets non-disclosing 404s for workspace/diagram/review links. Existing HTTP definitions were traced before changing locks; no new read/write path was added.
- **Realtime revocation:** after commit (never on rollback or validation/auth failure), the route asks the single-process in-memory hub to revoke that user across every diagram room in that workspace. The hub records each joined socket's `{userId, workspaceId, diagramId}` association and runs targeted revocation in each diagram's existing serial queue after the commit: only that user's sockets in that workspace (all tabs and all diagram rooms) receive terminal `{type:"error", opId:null, error:{code:"ACCESS_REVOKED", message:"Your access to this workspace was removed."}}` and close code `4403`, and their presence is removed with `participant-left` sent to remaining members. The room is not deleted, and the owner, other members, other rooms and other workspaces stay connected and keep editing. A queued edit rejected on its stale membership re-check leaves the room, but its connection association remains recorded long enough for the same queued revocation to close that socket. A join queued ahead of revocation is evicted after commit; a join after commit fails membership authorization. No other user or workspace is closed.
- **Terminal editor behavior:** `ACCESS_REVOKED` and close `4403` are classified as terminal access loss, distinct from diagram/workspace deletion (`DELETED`/`4404`). The affected editor stops reconnecting, clears the protected graph, pending edits, property draft and review/preview state, never reports discarded work as `Saved`, and shows a dedicated `Access removed` state (`Your access to this workspace was removed.`) with a working `Back to all workspaces` link to `/workspaces`. The existing deletion state and links are unchanged. Other tabs/sockets for the removed member in that workspace exit the same way; their sockets in another workspace keep working.
- **UI:** the owner sees one `Remove member` action beside each eligible regular member in the existing Members list; the owner's own row has no action, and regular members see no removal control. `RemoveMemberDialog` names the member, email and workspace, explains that access ends and that past contributions (discussions, revisions and decision notes) stay, defaults focus to `Cancel`, supports Escape/Cancel with focus restoration, blocks duplicate submits and keeps the member listed plus dialog open with an error on failure. On success the initiating owner's member list removes that row in place without reload or refetch and restores focus to a sensible fallback (workspace heading/list control) if the opener is gone.
- **Already-open non-editor pages:** no workspace-wide realtime list protocol was added. A separate owner or member client already open on the workspace dashboard, workspace detail/member list, or another non-editor page keeps showing stale workspace/member metadata until it refreshes or refetches; its next workspace/diagram/review request returns the non-disclosing 404/403, and old links show the existing unavailable state. Already-open editors in that workspace receive the targeted `ACCESS_REVOKED` treatment above. This matches the documented behavior for deletion/rename metadata.
- **Review limit:** no built-in subagent spawn tool is available in this runtime, so the lock/HTTP/realtime trace, source review and QA were performed directly by the orchestrator, not by an independent subagent. No browser was opened or operated; browser acceptance remains with the owner.

## Verification actually run

- New API integration `apps/api/test/member-removal.integration.test.ts` passed **8 tests** on disposable PostgreSQL database `parley_member_removal_test_1797716809`: successful removal preserving populated contributions and other-workspace access and allowing re-add; owner-protection/authorization/target-scoping/validation/repeat responses; forced rollback keeping membership and live editor unchanged; targeted multi-room/multi-socket revocation with presence removal and another member/other workspace still active; a locked edit committing before removal then being disconnected; an edit queued behind removal rejected by the locked membership re-check without writing; a join overlapping removal evicted after commit; and re-add fresh access without reviving the old socket or replaying a discarded edit.
- New web suite `apps/web/src/components/removeMember.test.ts` passed **10 tests**; combined focused web run with existing `workspaceDetail`, `deleteWorkspace`, `deleteDiagram`, `rename` and `api/members` suites passed **6 files / 56 tests** before the full gate. Coverage includes owner-only policy, DELETE 204/error parsing, dialog copy/focus/duplicate/failure/no-reload filter wiring, owner-only row action rendering, `ACCESS_REVOKED`/4403 parsing, terminal editor cleanup (graph/pending/drafts/review state, no reconnect, no false Saved, workspace-list link) and distinction from deletion.
- Full gate passed on fresh disposable PostgreSQL database `parley_member_removal_full_test_1797717316` (both disposable databases created and dropped; development `parley` and existing `parley_test` untouched): `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` (pre-existing >500 kB chunk-size notice only), `pnpm test` **63 files / 871 tests** (baseline 61 files / 853 tests plus 18 new tests), and `git diff --check`. Existing relevant regressions all passed inside that run, including `realtime.integration` (17), `live-editor.integration` (13), `workspace-deletion.integration` (7), `diagram-deletion.integration` (4), `renaming.integration` (8), `workspaces.integration` (15), `liveEditor` (34) and `realtime/client` (26).
- Not checked: rendered Firefox dialog/editor visuals, real pointer/keyboard/two-profile behavior, and manual browser acceptance. No browser or screenshot was used.

## Numbered Firefox acceptance checklist (four chunks, reusable disposable fixtures)

Prepare disposable data in Firefox; do not touch development fixtures unless intended. Use three signed-in profiles or private windows: **Owner** (`owner@example.test`), **Member** (`member@example.test`, the regular member to remove) and **Collaborator** (`collab@example.test`, a still-authorized regular member).

- **Workspace A** (`Parley A — Review Fixture`, owned by Owner) with Member and Collaborator as regular members. Add diagrams **A1 `Live room and rename`** and **A2 `Delete-target diagram`**, each populated with two connected nodes, a thread with a reply, a named revision and a revision-linked decision. Keep Workspace A alive throughout; **A2 is the only diagram permanent-delete target**. Workspace A is the rename target.
- **Workspace B** (`Parley B — Other access`, owned by Owner) with Member and Collaborator as members and a populated diagram **B1**. Keep Workspace B alive; it verifies the removed member's other-workspace access.
- **Workspace C** (`Parley C — Workspace delete target`, owned by Owner) with Collaborator as a member and a populated diagram **C1**. **C is the only workspace permanent-delete target**; do not use C elsewhere. A2 and C are separate targets so permanent deletes never destroy fixtures needed by later checks.

1. **Rename workspace (A):** as Owner open Workspace A and use `Rename workspace`. Confirm the current name is prefilled, empty/invalid input is rejected, Enter saves, Escape/Cancel closes and restores focus, duplicate submits are ignored, and saving the same normalized name is harmless. Rename A and confirm the header/workspace list update without reload and survive refresh. Confirm Member and Collaborator see no rename control, and diagram URLs/IDs and existing review data stay unchanged.
2. **Rename diagram (A1):** as Owner open A1 and use `Document details` → `Rename diagram`; verify prefill, Enter/Escape/Cancel, focus restoration and duplicate-submit blocking. Rename A1 and confirm the editor title/details and Workspace A diagram list show the new name without reload; URL/ID, graph, comments, revisions and decisions are unchanged. Confirm Member/Collaborator have no rename control and an already-open Collaborator editor shows the old name until reload (documented HTTP-only metadata behavior).
3. **Set up member-removal live state:** as Member open A1 in two tabs (leave an uncommitted local edit/property draft in one), open A2 in a third tab, and open B1 in another tab; keep Workspace B available. As Collaborator open A1 and A2 editors and keep them open. As Owner open Workspace A detail with Members expanded. Confirm Member appears in People presence on Collaborator's open A1/A2.
4. **Remove-member UI and dialog:** as Owner confirm `Remove member` appears only next to eligible regular members (not on Owner's own row), and Member/Collaborator profiles see no `Remove member` control anywhere. Open the dialog for Member: confirm it names Member, the member email and Workspace A's current name, and says access ends while past contributions (discussions, revisions, decision notes) stay. Confirm `Cancel` has default focus; test Escape and Cancel return focus without changing anything. Confirm rapid double-click/Enter does not submit twice; if the request is interrupted before success, the dialog stays open with an error and the member stays listed.
5. **Confirm removal in owner UI and data:** as Owner confirm removal. Verify Owner's member list removes Member in place without reload/refetch; refresh and confirm Member remains absent while Owner and Collaborator remain. Confirm Workspace A's diagrams A1/A2 and their discussions/replies, revisions and decision notes are unchanged with Member's historical attribution, and Workspace B still lists Member as a member. Owner and Collaborator can continue editing A1/A2.
6. **Removed member's editors and old HTTP links:** watch Member's open A1 tabs (including the unsaved edit) and A2 tab. Confirm they promptly leave editable state, clear graph/pending edits/drafts/review preview, never show `Saved` for discarded work, do not reconnect-loop, show `Access removed`, and offer `Back to all workspaces` linking to `/workspaces`. Confirm Member's presence disappears from Collaborator's People in A1/A2 while Owner and Collaborator stay connected and can edit. In Member's profile, reload old Workspace A, A1 and A2 URLs: they show the non-disclosing unavailable/not-found state with a working workspace-list link. An already-open non-editor Workspace A dashboard/detail tab in Member's profile stays stale until refresh/refetch (documented; no workspace-wide list protocol), then drops/unavailable; actions fail.
7. **Other-workspace access preserved:** in Member's profile confirm the already-open B1 editor still shows graph/presence and commits edits, and that `/workspaces` still lists Workspace B so Member can open B/B1 anew. Confirm Member remains signed in (account/session preserved) while Workspace A is inaccessible.
8. **Remove-then-re-add:** as Owner use the existing `Add member` flow on Workspace A with Member's email; confirm the row returns without reload. As Member open Workspace A/A1/A2 in a fresh tab or reload: fresh membership and current snapshot work, the discarded pre-removal edit is absent, and the old removed editor tabs stay terminal/unavailable and never revive/reconnect. Confirm edits from the fresh editor persist and Workspace B remains intact.
9. **Diagram deletion UI (target A2):** keep Collaborator's A2 editor open (optionally make an uncommitted edit) while Owner opens Workspace A. Confirm only Owner sees the row `Delete diagram` action. Click it for A2: confirm dialog names A2 and says its drawing, discussions, revisions and decision notes are permanently deleted; verify Cancel default focus, Escape/Cancel focus restore, duplicate-submit blocking and (if interrupted) retained row/dialog on failure. Confirm deletion: A2 disappears from Owner's list without reload; A1 and Workspace A survive and remain editable; B1 and Workspace C survive.
10. **Diagram deletion live and old-link behavior:** Collaborator's open A2 editor leaves editable state, never marks discarded work `Saved`, stops reconnecting and shows `Diagram no longer available` with working workspace/deletion-unavailable navigation links. A1 in Workspace A stays live/editable. Reloading old A2 URLs shows the unavailable state; review links for A2 no longer resolve. Confirm the earlier A1/A2 contribution checks are still visible for A1, and restore any A1 edits.
11. **Workspace deletion UI and live state (target C, separate):** as Collaborator open C1 editor (leave an uncommitted edit) and keep a second tab on Workspace C detail/dashboard. As Owner open Workspace C detail and confirm Workspace A/B remain untouched. Use `Delete workspace`: verify dialog names C and explains all diagrams and review history are permanently deleted; verify Cancel default focus, Escape/Cancel focus restore, duplicate-submit blocking and retained dialog/workspace on failure if interrupted. Confirm deletion: Owner returns to `/workspaces` without reload, C is absent from dashboard and editor Workspaces navigation, and A/B remain. Collaborator's C1 editor exits to the terminal unavailable state without `Saved`/reconnect and offers a working `Back to all workspaces`; Collaborator's separate Workspace C detail/dashboard tab stays stale until refresh/refetch (documented) then drops/unavailable. Reload old C/C1 URLs and confirm unavailable states; confirm all three accounts/sessions and Workspace A/B data remain intact.
12. **Final isolation sanity:** after all four chunks, confirm Workspace A (renamed, A1 present, A2 absent) and Workspace B (B1 present) remain usable for Owner/Member/Collaborator as appropriate, A1/B1 live edits converge across profiles, and Workspace C is absent. Only A2 and C were permanently deleted; do not delete Workspace A/B unless intentionally cleaning up after the checklist.

Older unrelated deferred checks remain in [known issues](known-issues.md) and earlier reports; they are intentionally kept separate from this four-chunk checklist.

## Exact changed files

Started from clean `main` at `2c80648`; all listed changes are this session's member-removal work. No mixed pre-existing changes were present. `apps/web/src/pages/workspaceDetail.test.ts` was changed only because the existing `MembersDisclosure` render now supplies the new `workspaceName`, `onRemove` and `onRemoved` props. No `report/`, `.env`, generated `dist/` or ignored files are part of the change.

Modified:

- `apps/api/src/realtime/protocol.ts`
- `apps/api/src/realtime/rooms.ts`
- `apps/api/src/realtime/routes.ts`
- `apps/api/src/workspaces/routes.ts`
- `apps/api/src/workspaces/service.ts`
- `apps/web/src/api/members.ts`
- `apps/web/src/components/MembersSection.tsx`
- `apps/web/src/diagrams/liveEditor.ts`
- `apps/web/src/diagrams/livePresentation.ts`
- `apps/web/src/pages/DiagramEditorPage.tsx`
- `apps/web/src/pages/WorkspaceDetailPage.tsx`
- `apps/web/src/pages/workspaceDetail.test.ts`
- `apps/web/src/realtime/client.ts`
- `apps/web/src/realtime/messages.ts`
- `apps/web/src/realtime/reconnect.ts`
- `apps/web/src/workspaces/WorkspaceContext.tsx`
- `apps/web/src/workspaces/presentation.ts`
- `packages/shared/src/index.ts`
- `docs/architecture/api-contracts.md`
- `docs/architecture/backend-architecture.md`
- `docs/architecture/database-model.md`
- `docs/architecture/realtime-protocol.md`
- `docs/decisions/realtime-synchronization.md`
- `docs/decisions/workspace-access.md`
- `docs/handover/development-handover.md`
- `docs/handover/known-issues.md`
- `docs/handover/latest-session-report.md`
- `docs/handover/project-status.md`

New:

- `apps/api/test/member-removal.integration.test.ts`
- `apps/web/src/components/RemoveMemberDialog.tsx`
- `apps/web/src/components/removeMember.test.ts`

## Git handoff for owner (not run)

Review `git status` first; stage only the intended paths above, then commit and push. These commands were not run by the agent.

```bash
git add \
  apps/api/src/realtime/protocol.ts \
  apps/api/src/realtime/rooms.ts \
  apps/api/src/realtime/routes.ts \
  apps/api/src/workspaces/routes.ts \
  apps/api/src/workspaces/service.ts \
  apps/api/test/member-removal.integration.test.ts \
  apps/web/src/api/members.ts \
  apps/web/src/components/MembersSection.tsx \
  apps/web/src/components/RemoveMemberDialog.tsx \
  apps/web/src/components/removeMember.test.ts \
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
  packages/shared/src/index.ts \
  docs/architecture/api-contracts.md \
  docs/architecture/backend-architecture.md \
  docs/architecture/database-model.md \
  docs/architecture/realtime-protocol.md \
  docs/decisions/realtime-synchronization.md \
  docs/decisions/workspace-access.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md

git commit -m "Allow workspace owners to remove workspace members" -m "Remove only the membership record, revoke that member's live workspace sockets after commit, clear their protected editor state, and preserve contributions, attribution and other-workspace access."
git push origin main
```

---

# Permanent workspace deletion

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This session started with a clean `main` at `a4537b5`, which already contains the workspace/diagram renaming and diagram deletion work; both were preserved untouched. This slice adds permanent workspace deletion only. No individual member removal, ownership transfer, trash/restore or `report/` files were changed.

## Policy and implementation

- **Authorization and scope:** `DELETE /api/workspaces/:id` is authenticated, workspace-owner-only and returns `204`. Regular members get `403 FORBIDDEN` (`Only the workspace owner can perform this action.`). Outsiders, missing workspaces and a repeated delete keep the identical non-disclosing `404 NOT_FOUND` (`Workspace not found.`). Unauthenticated requests get 401, invalid ids get 400 and the existing origin/JSON guards apply. Rejected or failed requests leave every row, room and UI state unchanged.
- **Atomic cascade:** verified existing foreign keys already cascade from `workspaces` to `workspace_memberships` and `diagrams`, and from `diagrams` to `diagram_operation_receipts`, `diagram_threads` and their replies, `diagram_revisions` and `diagram_decisions` (direct and composite revision link). No migration was added and no public diagram-delete endpoint is used. One transaction locks the workspace row `FOR UPDATE`, rechecks access and role, collects its diagram ids and deletes only the workspace. User accounts, sessions, and all other workspaces and their records stay intact.
- **Concurrency design:** diagram creation now takes `FOR SHARE` on the workspace row inside its insert transaction; workspace deletion takes `FOR UPDATE` on that same row. Existing locked diagram writes (`withLockedDiagram`) keep locking only the diagram row and read membership without locking the workspace row. A concurrent creation or edit that gets its lock first commits before deletion and is removed by the cascade; one that arrives after deletion commits finds no workspace/diagram row and fails with the existing non-disclosing 404 without writing orphan data. Deletion waits for in-progress edits on the cascaded diagram rows; there is no workspace-to-diagram-to-workspace lock cycle. The design relies on PostgreSQL row locks plus the verified `ON DELETE CASCADE` foreign keys.
- **Realtime and client state:** after commit, each deleted diagram id is evicted through its existing single-process realtime hub queue. Connected clients receive the reused terminal error `{type:"error", opId:null, error:{code:"DELETED", message:"Workspace no longer available."}}` and close code 4404, stop editing/reconnecting, never mark an uncommitted edit as Saved, and see `Diagram no longer available`. That unavailable state keeps `Back to workspace` and adds a working `Back to all workspaces` link to `/workspaces`. Joining during deletion is serialized per diagram: a client either joins before eviction and is evicted, or joins after commit and gets `NOT_FOUND`. Failed transactions skip eviction completely. Cross-process eviction is not claimed.
- **UI:** the workspace detail page shows one discreet owner-only `Workspace actions` section containing `Delete workspace`; regular members see neither. `DeleteWorkspaceDialog` names the workspace and states that all its diagrams and review history (discussions, revisions and decision notes) will be permanently deleted. Cancel receives default focus, Escape/Cancel dismiss and restore focus, duplicate submits are blocked, and a failure keeps the dialog open with its error and the current workspace retained. On success the workspace is removed from the initiating client's workspace context (dashboard list and editor `Workspaces` navigation) without reload, and the client returns to `/workspaces`. Old workspace URLs show `Workspace unavailable` with `Back to All workspaces`; old editor URLs show the unavailable state with a working workspace-list route.
- **Separate client:** no workspace-wide realtime list protocol was added. A second client already on the dashboard or workspace detail page needs a refresh or refetch to drop the workspace; its next workspace request/action receives the non-disclosing 404. Its open diagram editors exit via the reused `DELETED`/4404 eviction above.
- **Review limit:** no built-in subagent spawn tool was exposed, so the cascade/lock trace, implementation review and QA were direct orchestrator work, not independent. The project `frontend-design` skill was consulted; the dialog and action reuse the existing Parley components and tokens. No browser was opened, operated or screenshotted.

## Verification actually run

- Focused new suites passed 2 files / 15 tests: `apps/api/test/workspace-deletion.integration.test.ts` (7 tests) and `apps/web/src/components/deleteWorkspace.test.ts` (8 tests). API integration covers owner success on a workspace with multiple populated diagrams (threads, replies, revisions, revision-linked decisions, receipts) preserving another workspace, accounts and sessions; member 403, outsider/missing non-disclosure, unauthenticated 401, bad origin and invalid id; repeat deletion 404; forced rollback keeping data, room and client editable; active clients across two affected rooms exiting while another workspace room stays active and editable; a client joining during deletion being evicted after commit; concurrent creation before/after deletion; and concurrent edit before/after deletion. Web coverage covers owner-only policy, DELETE 204/error parsing, dialog copy/focus/duplicate/failure wiring, one owner-only action, no-reload context removal, workspace-specific terminal DELETED handling and unavailable-route workspace-list links.
- Existing regression suites stayed green: `diagram-deletion.integration` (4), `deleteDiagram` (9), `renaming.integration` (8), `rename` (9) and `workspaces.integration` (15); `workspaceDetail` was updated only for the new dialog's fourth focus fallback.
- Full gate passed on fresh disposable database `parley_ws_delete_full_test_1797714798` (created and dropped; development `parley` database untouched): `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` **61 files / 853 tests** (baseline 59 / 838 plus 15 new), `pnpm build` (existing >500 kB chunk notice only) and `git diff --check`.
- Not checked: rendered dialog visuals, pointer/keyboard browser behavior, real two-profile flow and rendered unavailable states (owner-only browser policy; no browser was operated).

## Numbered Firefox acceptance steps

Prepare two workspaces: workspace A owned by the owner with the member added and two diagrams, each populated with a thread reply, a named revision and a revision-linked decision; workspace B (owned by the owner or another account) with a populated diagram. Sign in with two browser profiles (owner and regular member).

1. **Owner/member visibility:** as the owner, open workspace A at `/workspaces/<workspaceAId>`. Confirm one discreet `Delete workspace` button appears at the bottom under `Workspace actions`. As the regular member in the second profile, open the same workspace and confirm no `Workspace actions` section or delete button appears.
2. **Cancel and Escape:** as the owner click `Delete workspace`. Confirm the dialog names workspace A and says all its diagrams and review history (discussions, revisions and decision notes) will be permanently deleted, and that `Cancel` has focus. Press Escape, reopen, then press Cancel: confirm nothing changes, focus returns to the opener (or the workspace heading if it is gone), and the workspace and diagrams remain.
3. **Two-profile deletion setup:** in the second profile (member), open the editor for one of workspace A's diagrams and leave it open; also keep the member's dashboard or workspace A detail page open in another tab. In the owner profile, open workspace A and click `Delete workspace`, then confirm. Confirm double-clicking/Enter during the request does not submit twice.
4. **Initiating client updates:** confirm the owner returns to `/workspaces` without a reload, workspace A is absent from the dashboard list, and opening the editor `Workspaces` navigation on workspace B (or any remaining workspace) shows no workspace A entry. Confirm workspace B still appears.
5. **Open editor eviction:** watch the member's already-open editor on workspace A. Confirm it promptly leaves editable state, never shows `Saved` for an uncommitted edit, does not loop on reconnect, shows `Diagram no longer available`, and offers `Back to all workspaces`; follow that link and confirm it reaches `/workspaces`.
6. **Separate dashboard/detail client:** in the member's other tab still on the workspace A dashboard or detail page, confirm the workspace stays visible until refresh/refetch (no workspace-wide realtime list update), then reload and confirm workspace A is gone. Confirm any attempted workspace action returns the non-disclosing unavailable/not-found state.
7. **Old links:** open workspace A's old `/workspaces/<workspaceAId>` URL in a fresh tab and confirm the clear `Workspace unavailable` state with `Back to All workspaces`. Open one deleted diagram's old `/workspaces/<workspaceAId>/diagrams/<diagramId>` URL and confirm `Diagram no longer available` with a working `Back to all workspaces` link.
8. **Preservation:** open workspace B and its diagram; confirm the graph, thread/reply, revisions, linked decision and members are intact and editable. Confirm both profiles remain signed in and can still list/open workspace B and other workspaces.
9. **Failure and authorization (optional):** with the owner's dialog open, stop the API or go offline, submit, and confirm the error appears, the dialog stays open and workspace A remains after recovering. As the regular member, issue `DELETE /api/workspaces/<workspaceAId>` directly and confirm `403 FORBIDDEN` with no deletion; as an outsider, confirm the same `404 NOT_FOUND` envelope as a missing workspace.

## Earlier deferred checks (not re-verified here)

Diagram deletion and workspace/diagram renaming remain `IMPLEMENTED_AWAITING_USER_VERIFICATION` with their earlier numbered Firefox checks preserved below and in the previous section of this report; this session did not re-run them. Older pending checks for queue/worker stencils, bend points, shape fill, arrowheads, shapes/rounding, browsing shell, auth polish and grouped stencils remain listed separately in [known issues](known-issues.md) and the preceding handover sections.

## Changed files and Git handoff

Starting state: clean `main` at `a4537b5`; that commit already contains the prior renaming and diagram-deletion work. There are no mixed pre-existing uncommitted files: every changed path below is this session's workspace-deletion work (the handover docs and the one updated workspace-detail expectation included). Nothing was staged, committed or pushed. `report/` files were not modified.

Modified:

- `apps/api/src/access/resource-access.ts`
- `apps/api/src/app.ts`
- `apps/api/src/diagrams/service.ts`
- `apps/api/src/realtime/rooms.ts`
- `apps/api/src/workspaces/routes.ts`
- `apps/api/src/workspaces/service.ts`
- `apps/web/src/api/workspaces.ts`
- `apps/web/src/pages/DiagramEditorPage.tsx`
- `apps/web/src/pages/WorkspaceDetailPage.tsx`
- `apps/web/src/pages/workspaceDetail.test.ts`
- `apps/web/src/workspaces/WorkspaceContext.tsx`
- `apps/web/src/workspaces/presentation.ts`
- `docs/handover/development-handover.md`
- `docs/handover/known-issues.md`
- `docs/handover/latest-session-report.md`
- `docs/handover/project-status.md`

New:

- `apps/api/test/workspace-deletion.integration.test.ts`
- `apps/web/src/components/DeleteWorkspaceDialog.tsx`
- `apps/web/src/components/deleteWorkspace.test.ts`

Read-only inspection commands:

```sh
git branch --show-current
git remote -v
git status --short
git diff --stat
git diff --check
```

Safe owner staging, commit and push commands (not run by the agent; branch `main`, remote `origin` = `git@github.com-personal:riffsmith/Parley.git`):

```sh
git add -- \
  apps/api/src/access/resource-access.ts \
  apps/api/src/app.ts \
  apps/api/src/diagrams/service.ts \
  apps/api/src/realtime/rooms.ts \
  apps/api/src/workspaces/routes.ts \
  apps/api/src/workspaces/service.ts \
  apps/api/test/workspace-deletion.integration.test.ts \
  apps/web/src/api/workspaces.ts \
  apps/web/src/components/DeleteWorkspaceDialog.tsx \
  apps/web/src/components/deleteWorkspace.test.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/pages/WorkspaceDetailPage.tsx \
  apps/web/src/pages/workspaceDetail.test.ts \
  apps/web/src/workspaces/WorkspaceContext.tsx \
  apps/web/src/workspaces/presentation.ts \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md
git diff --cached --check
git diff --cached --stat
git commit -m "Allow workspace owners to delete workspaces permanently"
git push origin main
```

---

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
