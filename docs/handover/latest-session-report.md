# Final canvas-first polish

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This is the last planned canvas-first polish slice.

- Add element fades from 94% opacity to fully visible over 120 ms ease-out under `prefers-reduced-motion: no-preference`. It appears instantly with reduced motion. The anchored panel keeps its measured bounds, stationary hit targets and internal scroll container. The trigger and panel keep their shared Firefox outside-pointer wrapper, with conditional mount and immediate removal.
- History uses the existing pending state to switch the same button from “Save revision” to “Saving…”. Both labels size the same grid cell, and a polite status announces pending. The existing submit ref blocks rapid duplicate POSTs. Failure restores the action and retains the draft with the existing inline error. Success uses the validated response’s revision name and source version. Request and route scope guards isolate late responses. Global Live/Saved, Retry and Resync remain on their existing paths.

## Verification

- Focused `pnpm test palette history revisions editorChrome navigation inspector liveEditor live-editor realtime reconnect` passed **15 files / 219 tests** using the disposable `parley_motion_test` database.
- Full `pnpm test` passed **45 files / 656 tests** on that isolated PostgreSQL database. The database was dropped and its socket-only instance stopped.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` passed. The build emitted the existing Vite chunk-size notice. The built stylesheet retained the picker’s no-preference media query.
- Read-only motion/accessibility and request/focus/realtime reviews ran before integration. The orchestrator integrated the changes. An independent read-only QA agent reviewed the production and test diff after integration and found no blockers.
- The repository’s frontend-design and React Flow accessibility and performance guidance informed the changes. The local research brief supplied reduced-motion guidance and Performance acceptance criteria.
- The picker checks use Node-rendered markup, CSS/source assertions and interaction policy. History checks cover pending display, synchronous guard wiring, stale responses, failure/draft retention and confirmed response use with source, reducer and API tests. No agent operated or automated a browser.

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

1. Run `pnpm dev` and open `http://127.0.0.1:5173/workspaces` in two signed-in Firefox profiles on the same build. Give both users workspace membership. Create a disposable shared diagram titled “Canvas polish acceptance” and open the same `/workspaces/<workspaceId>/diagrams/<diagramId>` in both profiles. Start empty at 1440 × 900 CSS px with normal motion. Wait for Live and read the confirmed version in Document details.
2. Tab to Add element and press Enter. Focus should land on Router immediately. Press Enter to insert Router, Tab to Database and press Space, then Tab to Component and press Enter twice as separate presses. Hold Enter on Component through key repeat and release. Expect two deliberate adds and one held-key add of Component, plus one Router and one Database. Open the picker by mouse and click a stencil’s icon immediately, including Router and Database in separate trials. Expect one insertion per click. Focus stays on the activated item and the picker stays open. Check that the first insert and later inserts land in usable canvas space. Compare counts and identities in both profiles.
3. Pan and zoom to an easily recognized landmark. Let both profiles settle and record the landmark and confirmed version. Browse without adding. Press Escape with an item focused and check focus returns to Add element. Reopen immediately and check the last used item has focus. Activate Return to canvas and check wrapper focus. Rapidly open, dismiss, and reopen with both pointer and keyboard. The entrance starts fresh, dismissal is immediate, and focus and activation are available during the entrance. Dismiss with a pointer on bare canvas and check that selection and drag stay idle. Dismiss via Canvas help and check that the clicked control still opens. Compare the landmark, zoom and version with the recorded values. Profile two should see no graph changes from browsing.
4. At 1024 × 640 CSS px with Inspector docked, confirm the picker and inserted nodes stay clear of the dock. At 390 × 844 CSS px, scroll inside the picker and check there is no horizontal overflow. Opening the Inspector sheet should dismiss the picker and hand focus to the modal. Check Return to canvas and visible focus in a short viewport or at 200% zoom. Check that pointer-open/dismiss keeps an uncommitted Properties label draft. Open a saved revision preview or navigate from the diagram with the picker open to check immediate dismissal; return to the same test diagram. Toggle OS reduced motion and repeat rapid reopen, immediate mouse and keyboard insertion, held-key repeat, narrow scrolling and Escape/Return focus. The picker should appear instantly. Restore normal motion for the next normal-motion comparison.
5. Open Inspector → History and let its list load. In Firefox Network, preserve the log and slow the response with throttling. Enter “Before firewall change”, submit, and immediately repeat clicks or Enter. Check the same button changes to “Saving…” at a stable width and only one POST goes to `/api/workspaces/<workspaceId>/diagrams/<diagramId>/revisions`. Check the 201 response’s `revision.id`, `revision.name` and `revision.sourceVersion` against the saved list entry and success notice. For failure, type “Retry draft” and use Network request blocking on that exact revision collection URL after History has loaded. Submit and check the inline error, restored action and intact draft. Remove the block and retry without retyping. Check the 201 and the confirmed success notice. Repeat the pending/failure/success checks with reduced motion. Request blocking on the collection URL may also block list reads while enabled. If checking navigation during a slow save, open another disposable diagram while the POST is pending and confirm its History never shows the first diagram’s success. Return to the test diagram for the remaining steps.
6. In the second profile, verify deliberate adds, a drag and a label edit arrive live. Check that browsing and saving revisions cause no graph, handle or viewport movement in either profile and no confirmed graph-version increase. Presence can still reflect normal pointer movement. Carry forward the mixed-graph checks in the same diagram. Add Client, Load balancer, API service, Rectangle and Text. Rename, resize and recolor Client and Load balancer, name two Components “Checkout UI” and “Checkout service”, and connect them with an edge labeled “HTTPS”. Connect the service to Database with “SQL”. Save a Before revision, edit a Component label, then save After. Check both profiles and reload for identity and persistence, preview Before, and compare with After. At editing lock, confirm the picker remains readable, focuses Return to canvas, and cannot insert. Restore connectivity. Workspaces acceptance stays tracked separately in [known issues](known-issues.md).
7. Run a short owner-only Firefox Performance comparison on the same busy diagram, with crossing edges, long labels and the second profile present. Keep viewport width, zoom, Inspector state, throttling and graph size consistent. Record comparable sequences with motion on and reduced motion on. Repeatedly open the picker, submit a revision and drag a node along a comparable path near the Inspector. Look for repeated canvas layout or paint during the 120 ms entrance and any repeatable drag input-to-paint regression. Check node and handle alignment. Record Firefox version, viewport, graph size, motion settings and results, and keep traces if there is a regression. A resting screenshot can show placement and focus. Use a trace or direct observation for motion timing and interruption. Crop or redact account details in any shared evidence.

## Git handoff

The initial and final branch state was `main` at `9aa63e2`, aligned with `origin/main` (0 ahead, 0 behind) and an empty index. The configured push remote is `git@github.com-personal:riffsmith/Parley.git`. The picker and Firefox mouse follow-up are already in that commit. The final tracked changes are the five motion source/test files and seven documentation updates listed below. There are no mixed files. The owner handles publication. Exclude local environment files, credentials, generated output and the pre-existing untracked `frontend-research.md` unless the owner opts in to the brief.

```bash
git status --short --branch
git diff --check
git diff
git ls-files --others --exclude-standard
git remote get-url --push origin
git rev-list --left-right --count HEAD...origin/main

git add -- \
  apps/web/src/diagrams/DiagramHistory.tsx \
  apps/web/src/diagrams/StencilPalette.tsx \
  apps/web/src/diagrams/history.test.ts \
  apps/web/src/diagrams/palette.test.ts \
  apps/web/src/styles/index.css \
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
git commit -m "Polish the element picker and revision save feedback"
git push origin main
```
