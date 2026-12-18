# Add element picker

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. The editor has one labeled Add element trigger and a compact, scrolling picker with Network, Services & data, Shapes & text and UML. All twelve existing stencils are available in their prior order. The empty canvas points to the same trigger. Browsing is local. Insertion uses the live controller’s existing node-create intent and the existing viewport-to-flow placement calculation, with the available canvas area constrained by the picker, the viewport and the bottom canvas tools. There are no new dependencies or graph, API, socket or database contract changes.

The picker remembers the last successfully queued stencil during the editor visit. Native buttons use a single click handler and suppress held Enter/Space repeats. Escape returns focus to Add element. Return to canvas focuses the canvas wrapper without scrolling it. Outside drawing gestures used for dismissal are consumed. Clicked controls keep their normal actions and focus. The inspector dock can coexist with the picker. Modal inspector, saved-revision preview and exit confirmation take precedence. The Workspaces desktop overlay dismisses quietly when the picker opens with the keyboard.

## Firefox mouse follow-up

The owner confirmed keyboard insertion and reported that clicking a stencil in Firefox did not add it. The outside-pointer handler’s boundary ref was detached, so it dismissed the picker on pointerdown before the stencil’s native click could run. The ref now points to the wrapper around the trigger and picker. Mouse and keyboard use the same insertion handler. Independent review and focused palette, Inspector, navigation and document-bar checks passed **4 files / 47 tests**, including the new wrapper binding regression. The owner then reported “Works” and supplied a desktop screenshot showing the anchored picker open over a populated canvas with Saved status. The report confirms the mouse fix. The screenshot records the resting layout.

## Rollout verification before the mouse follow-up

- Focused palette, editor, Inspector and realtime regressions passed **18 files / 258 tests**.
- Full `pnpm test` passed **45 files / 652 tests**, compared with the baseline of **45 files / 648 tests**. The picker suite replaces nine inline-palette checks with thirteen picker checks. Both runs used the disposable `parley_picker_test` database. The database was dropped and its isolated PostgreSQL instance stopped.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` passed. The build showed the existing Vite chunk-size notice.
- Node-rendered markup checks cover the twelve items, the grouped disclosure, and readable disabled states. Pure policy and source-wiring checks cover repeat filtering, focus targets, outside pointer routing, placement bounds and the live enqueue call. These checks do not exercise Firefox’s native event synthesis, scrolling or rendered geometry.
- Read-only picker/layout and insertion/focus/realtime reviewers ran before integration. Independent QA reviewed the integration and ran **4 files / 45 tests** before the final preview-blocking regression was added. The integration disables Add element during higher-priority surfaces and caps the picker at 12rem as a result of preview reopen and first-node Fit findings. The existing initial Fit behavior remains in React Flow, so first placement on an empty canvas is on the owner checklist.
- Both repository skills, frontend-design and React Flow, were used. No agent opened or automated a browser.

## Owner acceptance

The owner confirmed keyboard insertion and the mouse fix. The remaining picker checks are pending, including held-key repeat, narrow layout, focus return, version and viewport stability, and two-profile persistence. The document bar remains accepted on the owner’s “Works fine” and two desktop screenshots. The Inspector remains accepted on the owner’s “Works.” and two desktop screenshots. Narrow-width, keyboard and other checks that the owner did not individually report remain unreported. The earlier inline palette is superseded. Its group disclosure, section heading and old tab-route checks no longer apply. Mixed-graph persistence and the Client, Load balancer and Component identity checks carry forward. Workspaces overlay and sheet acceptance stays pending.

## Owner Firefox checklist

1. Run `pnpm dev` and open `http://127.0.0.1:5173/workspaces` in two signed-in Firefox profiles on the same build. Use a disposable shared diagram at `/workspaces/<workspaceId>/diagrams/<diagramId>` with a title such as “Picker acceptance”. Start empty and give both profiles workspace membership. Open the diagram in both profiles, wait for Live, then read the confirmed version in Document details.
2. At **1440 × 900 CSS px**, use the keyboard only for the insertion sequence. Tab to Add element and press Enter. Focus should land on Router. Press Enter to add Router, Tab through Network and Services & data to Database, and press Space. Tab to Component under UML and press Enter. Press Enter again deliberately. Confirm that the graph has exactly four new nodes in all, including exactly two Components. Check that the picker stays open, focus stays on each activated item, the first node and later nodes appear in usable canvas space, and the second profile receives exactly those four adds. Check icons and names. In a separate hold check, hold Enter through repeat on Component and release. Count exactly one further insertion in each profile. Then open Add element with the mouse and click Router once. Confirm exactly one more Router appears in each profile and the picker stays open. Repeat by clicking Database’s icon.
3. With Component focused, press Escape and check focus on Add element. Reopen and check focus on Component. Use Shift+Tab and Tab to visit nearby entries, then activate Return to canvas using the keyboard. Verify focus on the canvas wrapper with no pan, zoom or Fit. With both profiles settled, record the confirmed version and a panned, zoomed landmark. Repeat browsing, Escape and Return to canvas without activating a stencil. The confirmed version and landmark stay fixed and the other profile receives no additions. On a blank canvas region, pointer-dismiss the picker and verify no selection change or drag. Open again and click a named control such as Canvas help. Confirm that the click reaches the control.
4. Repeat the keyboard insertion and dismissal sequence at **1024 × 640 CSS px** with Inspector open where it docks. Verify that placement stays clear of the dock and picker. At **390 × 844 CSS px**, check internal picker scrolling, no horizontal page overflow, visible keyboard focus, and that opening Inspector closes the picker while the modal sheet has focus. Close Inspector and repeat the keyboard sequence. At 200% browser zoom or in a short scrolled window, check that the focused control and Return to canvas remain reachable. With a selected node and a typed, uncommitted Properties label, pointer-open and dismiss the picker. The draft should still be present, and the confirmed version should match the value before browsing. Open a saved revision preview and verify its Escape behavior and focus return.
5. Put the first profile offline after both have settled and leave the second online. Once editing is locked, open Add element. Confirm all four groups remain readable, the reason says editing is locked, and focus goes to Return to canvas. Attempt to activate a stencil and verify no copy or version change in either profile. Restore connectivity and confirm the normal picker becomes available once live editing is ready.
6. On the disposable graph, add API service, Rectangle and Text as well. Add Client and Load balancer from Network and connect Router → API service → Database. Check both profiles for Client, Load balancer and Component glyphs. Rename Client and Load balancer, change their size and border, and connect each to another node. Name two Components `Checkout UI` and `Checkout service`, connect them with an edge labeled `HTTPS`, and connect the service to Database with an edge labeled `SQL`. Capture a Before revision, make a Component label change, then capture After. Verify the Before preview’s identities and compare After for the changed Component. Reload both profiles and verify the mixed graph, connections, renamed node identities, sizes and borders persist. Earlier Workspaces acceptance remains available in [known issues](known-issues.md).
7. Record Firefox version, actual viewport, and results. If supplying screenshots, capture the open picker with Component focused, a newly added node with the Inspector dock visible, and the narrow or locked picker. Crop or redact account details.

## Git handoff

Initial and final state are on `main` at `d5b7ad0`, aligned with `origin/main` at 0 ahead and 0 behind. The configured fetch and push remote is `git@github.com-personal:riffsmith/Parley.git`. The previous document-bar work is committed. The index was empty at entry and at handoff. All tracked modifications below belong to this slice. The only unrelated worktree item is the pre-existing untracked `frontend-research.md`, which was read for context and excluded. There are no mixed paths. The owner handles staging, commit and push.

```bash
git status --short --branch
git diff --check
git diff
git ls-files --others --exclude-standard
git remote get-url --push origin
git rev-list --left-right --count HEAD...origin/main
```

Stage only the paths below. Exclude credentials, local environment files, generated output and the research brief.

```bash
git add -- \
  apps/web/src/components/EditorWorkspaceNavigation.tsx \
  apps/web/src/diagrams/StencilPalette.tsx \
  apps/web/src/diagrams/palette.test.ts \
  apps/web/src/diagrams/palette.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  docs/architecture/frontend-architecture.md \
  docs/design/interaction-specifications.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md

git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "Replace the stencil band with an Add element picker"
git push origin main
```
