# Latest session report

This report covers only the latest session (canvas-first right inspector disclosure) and is replaced by each new session. Records of the earlier uncommitted slices — grouped palette, Client/Load balancer and UML Component stencils, and canvas-first workspace navigation, including their pending owner Firefox checks — live in the [development handover](development-handover.md), [known issues](known-issues.md) and the [task ledger](../implementation/task-breakdown.md); their combined staging paths and mixed-file notes are in the Git handoff below.

## Post-MVP right-inspector disclosure

Status: `ACCEPTED`. This slice implements only the independently collapsible right inspector surface while preserving the existing uncommitted stencil/palette and workspace-navigation work. It adds no API, database, socket, dependency, shared-contract, document, graph-write, CSS-token or new-draft-persistence change. The next approved slice — the document bar and canvas chrome — was not started.

### What changed

- `apps/web/src/diagrams/inspector.ts` holds the local inspector presentation policy: the four panel ids/labels and native Panel selector options, initial closed/Properties state, per-user browser `localStorage` preference (`parley:editor:inspector:<userId>`, best-effort and never sent over the network), the 320px dock width / 12px gap / 560px minimum remaining canvas constants, dock-vs-sheet surface resolution, explicit open/close focus targets, preview-close focus routing, trigger-focus restoration reasons and dock Escape gating.
- `apps/web/src/pages/DiagramEditorPage.tsx` mounts one always-present inspector `<dialog>` host instead of conditionally rendering or duplicating panels. The stable, visibly labeled `Inspector` trigger sits beside the Add element control; the inspector starts closed on first visit with Properties selected. On desktop it is a 320px right dock only when at least 560px of drawing width remains after the 320px dock and 12px gap (`grid-cols-[minmax(0,1fr)_320px]`); otherwise it is a labeled full-width modal sheet (`showModal()`) with an inert background, contained focus and visible Close. Both surfaces share one header — Inspector heading, visible Hide (dock) or Close (sheet), and a labeled native Panel `<select>` offering Properties, Comments, History and Decisions without wrapped tabs — and one internally scrolling aligned body. The dock body also has a viewport max-height so it scrolls internally in the docked-but-below-`lg` width band. Inactive panels stay mounted with `hidden`, keeping controls out of tab order while preserving drafts and outstanding requests.
- Desktop visibility and the last panel are remembered per signed-in user in this browser only; panel choices never enter routes, history, graph documents, peer updates or API/socket messages. Narrow sheets start closed on entry and reload even when the remembered desktop preference is open; a live dock-to-narrow transition preserves an open inspector as a transient sheet, while narrow-to-desktop clears the transient sheet and derives the dock from desktop visibility. An in-app data retry behaves like fresh entry and clears the transient sheet. Selecting an element never reopens a deliberately hidden inspector.
- Focus: opening from the trigger focuses the Panel selector; Hide, Close, toggle-close and Escape return focus to the trigger. F2 from the canvas opens Properties and focuses the label end (or the Properties heading when editing is unavailable). Properties → Back to canvas and pending-work exit guards are unchanged. Closing a revision preview returns focus to the opener heading when that panel is still visible, otherwise the visible Panel selector, otherwise the Inspector trigger — never the document body. The panel-local preview-dismiss heading focus was removed; History and Decisions now accept optional heading refs. Escape closes the innermost picker, dialog or preview first: preview window-capture wins, the sheet uses native cancel, the custom color picker stops Escape, and dock Escape applies only when focus is inside the inspector or its trigger, no other modal dialog or preview is open, and the event was not default-prevented.
- Draft preservation and blur handling: `DiagramProperties` accepts a suppression ref and `propertyEditor.ts` adds `commitPropertyTextOnBlur`. Hide, Close, preview-opening sheet closure, scope/account changes, data retry and breakpoint transitions suppress the transient Properties blur commit while leaving the dirty label mounted, so it is not committed, discarded or applied to another node; normal blur and Enter still commit, and existing target-change and remote-deletion behavior stand. Suppression is synchronized before pointerdown blur, any active field inside the dialog is explicitly blurred while suppression is active, and the flag resets on the next animation frame and on document `pointerup`/`pointercancel`.
- Gesture safety: React Flow pan/wheel move (`onMoveStart`/`onMoveEnd`), node drag, selection drag, box selection, connection drag, and corner-resize start/end via `NodeResizeContext` maintain an active-gesture set. Dock show/hide and breakpoint changes during a gesture set a pending flag and apply after the final gesture settles. UI toggles never call Fit/recenter, shift the canvas origin, animate width, enqueue graph operations or change version; the live canvas, controller and room stay mounted.
- Mutual exclusion and panel alignment: `EditorWorkspaceNavigation` accepts `sheetBlocked={inspectorSurface === "sheet"}` and quietly closes its own narrow sheet when the inspector sheet becomes active, preventing stacked modal sheets; navigation's Outside/Escape checks only treat modal dialogs as higher-priority blockers so the non-modal dock does not block it. The per-panel card chrome/internal scrolling wrappers were removed from Properties/Comments/History/Decisions so the inspector owns alignment and scrolling; comparison auto-scroll and long revision wrapping remain intact.
- Tests: new `apps/web/src/diagrams/inspector.test.ts` (17 tests) covers defaults, per-user preference parsing/reading/writing/fallback, panel labels/options, dock threshold and surface policy, focus targets, trigger-focus reasons and Escape gating, plus static contracts for the single dialog host, selector, mounted panels, gesture deferral, blur suppression, focus routing and Workspaces sheet mutual exclusion. `liveEditor.test.ts` adds a suspended-hide blur-versus-ordinary-commit test; `history.test.ts`, `decisions.test.ts`, `navigation.test.ts` and `liveEditor.test.ts` were updated for the new selector/panel/workspace mutual-exclusion contracts.
- Docs updated: `frontend-architecture.md`, `design-system.md`, `interaction-specifications.md`, the four handover files and the task ledger. `frontend-research.md` remains untracked and was not modified.

### Verification results (agent)

- Focused regression on the integrated working tree: `pnpm exec vitest run` for `inspector`, `history`, `decisions`, `navigation`, `liveEditor`, `properties`, `nodeResize` and `palette` — **8 files / 136 tests passed**.
- Full gate on a fresh disposable PostgreSQL database `parley_inspector_test` (created, used and dropped after the run; the development `parley` database and existing `parley_test` were untouched): `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` (pre-existing >500 kB React Flow chunk notice only), `pnpm test` — **44 files / 644 tests passed** (baseline 43 files / 626 tests plus 17 new inspector tests and 1 new blur test), and `git diff --check` — all passed.
- Automated coverage here is pure policy/unit and source-static contract checking only, because the repo has no DOM testing library. Rendered layout, real focus movement, native dialog/select behavior, scrolling, pointer gestures and actual browser geometry remain owner Firefox evidence.
- Not checked by agents: any browser operation/automation/screenshot, actual dock/sheet geometry and focus rings, rendered internal scrolling at narrow/zoomed widths, multi-profile live continuity and rendered visuals.

### Review notes

- Three active subagents were used at most: (1) a read-only layout/responsive review and (2) a read-only draft/focus/realtime lifecycle review both reviewed the plan before integration and their recommendations were adopted; (3) an independent read-only QA subagent reviewed the integrated diff after implementation. QA reported **no blockers**. Its checks passed: web `tsc --noEmit`, web Vitest 28 files / 449 tests, API diagram-document unit 25 tests, root eslint, Prettier, `pnpm build` and `git diff --check`.
- QA findings dispositioned: the medium finding (no height cap on the docked inspector in the 892–1023px viewport band where the grid is not yet `lg` height-constrained) was fixed by adding a viewport `max-h-[calc(100vh-2rem)]` to the dock surface so the body scrolls internally; the low auth-user-switch stale blur suppression was fixed by scheduling the suppression reset on user change; the low in-app retry reopening a narrow sheet was fixed by clearing the transient sheet, suppression and pending focus in the load reset. The low Firefox open-`<select>` Escape behavior and cancelled-gesture key leak remain explicit owner checks because they depend on native browser/pointer event delivery. The forward-compatible unused exports and static-only test gaps were acknowledged; the pre-existing preview-capture Escape versus a `ConfirmDialog` above it was recorded as pre-existing, not a regression.

### Owner acceptance evidence

The owner reported **"Works."** and supplied two desktop screenshots: one with the inspector closed (full-width canvas, stable `Inspector` trigger beside the Add element controls) and one with the 320px right History dock open showing the aligned Inspector header with Hide and the labeled native Panel selector, revision form/list and unchanged live canvas landmark/version. No browser was operated by agents; the screenshots were inspected as owner-supplied evidence. This accepts the right-inspector disclosure slice; the earlier palette/stencil and workspace-navigation slices remain separate pending acceptance records. The checklist below is retained as the recorded verification reference.

### Owner Firefox checklist (owner acceptance evidence)

Prerequisites: `pnpm db:up`, the existing migrated development database, `pnpm dev:api` and `pnpm dev:web`, signed in with a disposable diagram. No migration is needed.

1. **First visit.** Load a diagram editor for the first time in a clean profile/storage: the `Inspector` trigger is visible beside the Add element controls, the inspector is closed and the canvas uses the full width. With nothing selected, open `Inspector`: the dock/sheet shows Properties selected and the existing no-selection Properties message; focus lands on the `Panel` selector.
2. **Desktop dock and threshold.** At a wide desktop viewport (for example 1440px or 1280px) open `Inspector`: a 320px right dock appears with a 12px gap, the canvas landmark and zoom controls do not shift/Fit/recenter, and the canvas keeps at least 560px of drawing width. At widths where the remaining canvas would be below 560px (and at narrow/mobile widths), the same single surface becomes a labeled full-width modal sheet with a dimmed inert background, contained Tab order and a visible `Close` button; Escape closes only the sheet. Check the body scrolls internally with long Comments/History content, including a viewport below `lg` but wide enough to dock (for example a 960×540px CSS viewport or desktop 200% zoom) so the dock cannot grow the page.
3. **Visible controls and four destinations.** Confirm the header shows `Inspector`, `Hide` on the dock or `Close` on the sheet, and a labeled native `Panel` selector. Choose Properties, Comments, History and Decisions: all four are reachable without wrapped tabs or horizontal page overflow, and switching changes no graph data, version, route, browser-history entry or peer state.
4. **Remembered preferences.** On desktop choose History (or another panel), hide the inspector, open it again and reload: visibility and last panel return for that signed-in user in this browser. Sign in as a different user in the same browser and confirm separate preferences. At narrow width reload or re-enter even with remembered desktop visibility open: the sheet starts closed. Resize from a narrow open sheet to desktop (visible preference) and back: the open inspector transitions between sheet and dock without resetting panel/drafts, and navigating/retrying data starts narrow sheets closed.
5. **Hide/select/selection.** Select a node, hide the inspector with `Hide`/`Close`/Escape/toggle, then click other nodes: the deliberately closed inspector must not reopen. Check `Escape`/`Hide`/`Close`/toggle return focus to the `Inspector` trigger, and opening from the trigger always focuses the Panel selector.
6. **Draft preservation and blur rules.** Create a dirty Properties label (do not blur), a Comments reply/thread draft, a Decisions title/explanation draft, a History revision-name and comparison selection. Hide/reopen, switch all four panels, and resize across the dock/sheet breakpoint: drafts, typed text and pending requests remain. With a dirty Properties label, hide or trigger a breakpoint change: the label must not be committed, discarded or applied to another node; normal blur or Enter still commits it, and target-change/remote-deletion behavior is unchanged. Reload and confirm local form drafts are not persisted.
7. **Focus routing.** Select a node and press F2 from the canvas: Properties opens (even from another panel), focus lands at the end of the label field; with no selection or read-only editing, F2 focuses the Properties heading. Confirm `Back to canvas` still returns focus to the canvas. Open a revision preview from History/Decisions, then close via Escape or Close preview: focus returns to the opener heading when that panel is still visible; if another panel is visible it lands on the visible Panel selector; if the inspector was hidden it lands on the `Inspector` trigger — never the document body.
8. **Escape precedence and pickers.** With the custom border-color picker open, Escape closes only the picker. Focus the Panel selector, open its dropdown and press Escape (Firefox check): the native popup should close first rather than also hiding the dock. With the dock focused, Escape hides it; focus outside the inspector (canvas, zoom controls, header/text fields) and press Escape: unrelated canvas/text behavior is not intercepted and the dock stays open. With History/Decisions revision preview open, Escape closes only the preview. Confirm narrow Inspector and Workspaces sheets never stack and Escape/Close dismiss the innermost surface.
9. **Gesture and live safety.** During an active pan/wheel zoom, node drag, selection/box drag, connection drag or corner resize, toggle Hide/Inspector or resize across the breakpoint: the layout change waits until the gesture settles and does not Fit/recenter/animate width/shift origin or enqueue graph edits; the canvas/controller/room stay mounted and version changes only for real edits. Cancel a drag/zoom mid-gesture and then toggle the inspector: it must still apply immediately. Confirm a second signed-in profile stays Live with no spurious version/operations from UI toggles.
10. **Existing guards.** Confirm `Back to canvas`, in-app navigation and pending-work exit dialogs still behave as before, and that no API/socket request is made by inspector show/hide/panel/resize actions except the panels' existing explicit Refresh/capture/preview requests.

**Screenshot request:** one wide desktop screenshot with the 320px dock open showing a selected node's Properties and the `Inspector` trigger/palette; one desktop screenshot with the dock closed; one narrow screenshot with the full-width modal sheet open showing the header, Panel selector and Close; and, if possible, one at 200% zoom or a 960×540 CSS viewport showing internal scrolling with long History content.

### Git handoff

- **State at session end:** branch `main` tracking `origin/main` (push remote `origin` = `git@github.com-personal:riffsmith/Parley.git`), HEAD still `3c528a2` (`Add custom border colors to nodes`). **Nothing is staged, committed or pushed.** Agents did not stage, commit, push, create branches or worktrees. Git shows 39 modified and 10 untracked entries, mixing four prior uncommitted slices with this inspector slice.
- **This slice's intended paths:** new `apps/web/src/diagrams/inspector.ts` and `apps/web/src/diagrams/inspector.test.ts`; modified `apps/web/src/pages/DiagramEditorPage.tsx`, `apps/web/src/diagrams/DiagramComments.tsx`, `apps/web/src/diagrams/DiagramDecisions.tsx`, `apps/web/src/diagrams/DiagramHistory.tsx`, `apps/web/src/diagrams/DiagramProperties.tsx`, `apps/web/src/diagrams/ParleyCanvasNode.tsx`, `apps/web/src/diagrams/nodeResizeContext.ts`, `apps/web/src/diagrams/propertyEditor.ts`, `apps/web/src/diagrams/liveEditor.test.ts`, `apps/web/src/diagrams/history.test.ts`, `apps/web/src/diagrams/decisions.test.ts`, `apps/web/src/components/EditorWorkspaceNavigation.tsx`, `apps/web/src/components/navigation.ts`, `apps/web/src/components/navigation.test.ts`, and the docs listed in the staging command below. It adds no API/database/shared/packages/realtime production changes.
- **Earlier uncommitted work still in the tree (prerequisites, not this slice alone):** grouped palette, Client/Load balancer and UML Component stencils, and canvas-first workspace navigation — including `packages/shared`, API validation/tests, `document.ts`, `stencils.ts`, `palette.ts`, `StencilPalette.tsx`, `revisionComparison.ts`, `realtime/messages.ts`, `realtime/client.test.ts`, `App.tsx`, `AppShell.tsx`, `WorkspaceNavigationList.tsx`, and their docs. These remain pending owner Firefox acceptance.
- **Mixed files (contain earlier work and this slice — review or use `git add -p` if splitting commits):** `apps/web/src/pages/DiagramEditorPage.tsx` (palette/navigation plus inspector integration); untracked prior-navigation files `apps/web/src/components/EditorWorkspaceNavigation.tsx`, `navigation.ts`, `navigation.test.ts` (now also contain the inspector-sheet mutual-exclusion changes); `apps/web/src/diagrams/history.test.ts` (earlier grid assertion plus inspector panel contract); docs `docs/architecture/frontend-architecture.md`, `docs/design/design-system.md`, `docs/design/interaction-specifications.md`, `docs/implementation/task-breakdown.md` and all four `docs/handover/*.md` files.
- **Do not stage:** `.env`, `node_modules/`, generated `dist/` output, screenshots, unrelated owner changes, or untracked `frontend-research.md` unless the owner chooses to track the brief. No credentials or generated files were created by this slice; the disposable `parley_inspector_test` database was dropped.

**Read-only inspection commands:**

```sh
git status --short
git diff --stat
git diff --check
git diff -- apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/diagrams/DiagramProperties.tsx \
  apps/web/src/diagrams/DiagramComments.tsx \
  apps/web/src/diagrams/DiagramHistory.tsx \
  apps/web/src/diagrams/DiagramDecisions.tsx \
  apps/web/src/diagrams/propertyEditor.ts \
  apps/web/src/diagrams/ParleyCanvasNode.tsx \
  apps/web/src/diagrams/nodeResizeContext.ts \
  apps/web/src/components/EditorWorkspaceNavigation.tsx \
  apps/web/src/components/navigation.ts
git diff -- docs/handover docs/architecture/frontend-architecture.md \
  docs/design/design-system.md docs/design/interaction-specifications.md \
  docs/implementation/task-breakdown.md
```

New untracked slice files can be read directly: `apps/web/src/diagrams/inspector.ts` and `apps/web/src/diagrams/inspector.test.ts` (plus the pre-existing untracked prior-slice files listed above).

**Suggested combined staging (all four uncommitted slices, after owner review):**

```sh
git add \
  packages/shared/src/index.ts \
  apps/api/src/diagrams/validation.ts \
  apps/api/test/diagram-document.unit.test.ts \
  apps/api/test/diagrams-save.integration.test.ts \
  apps/api/test/live-editor.integration.test.ts \
  apps/api/test/revisions.integration.test.ts \
  apps/web/src/App.tsx \
  apps/web/src/api/diagrams.ts \
  apps/web/src/api/diagrams.test.ts \
  apps/web/src/components/AppShell.tsx \
  apps/web/src/components/EditorWorkspaceNavigation.tsx \
  apps/web/src/components/WorkspaceNavigationList.tsx \
  apps/web/src/components/navigation.ts \
  apps/web/src/components/navigation.test.ts \
  apps/web/src/diagrams/DiagramComments.tsx \
  apps/web/src/diagrams/DiagramDecisions.tsx \
  apps/web/src/diagrams/DiagramHistory.tsx \
  apps/web/src/diagrams/DiagramProperties.tsx \
  apps/web/src/diagrams/ParleyCanvasNode.tsx \
  apps/web/src/diagrams/StencilPalette.tsx \
  apps/web/src/diagrams/decisions.test.ts \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/document.test.ts \
  apps/web/src/diagrams/history.test.ts \
  apps/web/src/diagrams/inspector.ts \
  apps/web/src/diagrams/inspector.test.ts \
  apps/web/src/diagrams/liveEditor.test.ts \
  apps/web/src/diagrams/nodeResizeContext.ts \
  apps/web/src/diagrams/palette.ts \
  apps/web/src/diagrams/palette.test.ts \
  apps/web/src/diagrams/propertyEditor.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/revisionComparison.test.ts \
  apps/web/src/diagrams/stencils.ts \
  apps/web/src/diagrams/stencils.test.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/client.test.ts \
  apps/web/src/realtime/messages.ts \
  docs/architecture/diagram-document.md \
  docs/architecture/frontend-architecture.md \
  docs/design/design-system.md \
  docs/design/interaction-specifications.md \
  docs/handover/development-handover.md \
  docs/handover/latest-session-report.md \
  docs/handover/known-issues.md \
  docs/handover/project-status.md \
  docs/implementation/demonstration-plan.md \
  docs/implementation/task-breakdown.md
git diff --cached --stat
git diff --cached --check
git diff --cached -- apps/web/src/diagrams/inspector.ts \
  apps/web/src/diagrams/inspector.test.ts apps/web/src/pages/DiagramEditorPage.tsx
git commit -m "Add new stencils, workspace navigation and collapsible inspector"
git push origin main
```

If the owner splits slices into separate commits, use `git add -p` on the mixed files above and review each commit separately; the standalone inspector commit message can be `Collapse and dock the editor inspector on demand`. Branch is `main`; configured remote is `origin` (`git@github.com-personal:riffsmith/Parley.git`).
