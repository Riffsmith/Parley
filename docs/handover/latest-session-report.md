# Editor document bar and canvas controls

Status `ACCEPTED`. The right Inspector remains `ACCEPTED`. The grouped palette, Client/Load balancer, UML Component and Workspaces overlay/sheet retain their prior pending owner checks. All of that earlier work was already committed in `23764b4` when this session started.

The diagram route now has one document bar with Workspaces, the guarded parent link, the title and textual live/save state. Document details exposes the full title, the socket-confirmed version and the UTC timestamp from the HTTP metadata loaded on entry. People counts distinct connected users and marks the local account. Account uses the existing server-confirmed logout and preserves pending and error Retry state across editor loading transitions. The existing logout path has no pending-work confirmation. Editor navigation away from the diagram still uses the pending-work guard.

Retry, Resync and the existing warning and unconfirmed-work text stay in the main editor. Status wraps onto its own row at narrower widths. Delete selected appears near Canvas help for editable node, edge or multiple selections. Keyboard activation forwards focus to the canvas when deletion queues successfully. Canvas help retains move, connect, resize, Delete and F2 instructions. The canvas has a concise accessible description with help closed. The bottom-left zoom and Fit controls remain in place.

Three read-only subagent reviews ran. Layout and focus/status/guard reviewed before integration. Independent QA reviewed the integrated diff and flagged two issues, which were fixed. Logout state now lives at the stable page scope and opening revision preview closes open header disclosures before taking Escape priority. Automated UI coverage uses Node-rendered markup and source assertions. Rendered geometry and actual Firefox focus remain pending owner checks.

## Verification

- Focused editor, navigation, Inspector and realtime regressions passed **18 files / 254 tests**.
- Full `pnpm test` passed **45 files / 648 tests**, up from the **44 files / 644 tests** baseline. The new editor chrome suite adds five checks and one superseded route-policy check was replaced by the updated shell wiring test.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` passed. Vite reported the existing bundle-size warning.
- Both test runs used the disposable PostgreSQL database `parley_document_bar_test`. The database was dropped and its isolated PostgreSQL instance stopped.

## Owner acceptance

The owner reported “Works fine” and supplied two desktop screenshots. Both show the long diagram title, Saved status and the closed Inspector. One shows Canvas help open with Delete selected absent. The other shows Delete selected beside Canvas help while a node is selected. The canvas elements occupy the same positions in both screenshots. The owner did not report individual results for narrow widths, keyboard focus, version checks or two-profile recovery.

## Owner Firefox checklist

1. Run `pnpm dev`. Open `http://127.0.0.1:5173/workspaces` and its workspace detail page. Confirm the existing Parley masthead, Account/Log out presentation and workspace rail are present. Open a disposable shared diagram at `/workspaces/<workspaceId>/diagrams/<diagramId>` with a long title such as “Regional office network failover paths and edge routing review for the architecture walkthrough”. Add two connected nodes for the deletion checks.
2. Verify the document bar at desktop width, then narrow the window or use 200% zoom. Confirm the workspace link, title and textual status remain readable, with status and its actions on a separate row at narrow widths. Open Document details to read the full title, version and UTC timestamp.
3. Tab to Document details, People, Account and Canvas help. Open each with Enter or Space and close it with Escape. Check that focus returns to that trigger, only that surface closes, and browser history gains no entry. Before and after opening each, compare the confirmed version and the location of a node after panning or zooming. The version and viewport should match. With an unsaved Properties label draft, pointer-open a disclosure and confirm opening it does not submit the draft.
4. Close Inspector. Click blank canvas and confirm Delete selected is absent. Select an edge and use the contextual action with the keyboard. Confirm focus returns to the canvas without shifting the viewport. Repeat with multiple selected elements and check that zoom/Fit stay in the bottom-left corner.
5. Open the same diagram in a second signed-in Firefox profile. Put the first profile offline and leave the second online. Check that the first shows Reconnecting and then Offline with Retry if reconnect attempts exhaust. Confirm the second stays Live. Restore connectivity and use Retry if shown. Confirm any unconfirmed-work warning and any offered Resync remain visible at narrow width. If reporting a layout issue, include the narrow editor with its status row visible.

## Git handoff

The session started on `main` at `23764b4`, tracking `origin/main` at 0 ahead / 0 behind. The configured push URL is `git@github.com-personal:riffsmith/Parley.git`. The index was empty at entry and at handoff. The sole pre-existing worktree item was untracked `frontend-research.md`. It was read for context and is excluded from staging. There are no mixed tracked files. The owner handles all Git writes.

```bash
git status --short --branch
git diff --check
git diff
git ls-files --others --exclude-standard
git remote get-url --push origin
git rev-list --left-right --count HEAD...origin/main
```

Stage the intended session files only. Keep credentials, environment files, generated output and the research brief outside the index.

```bash
git add -- \
  apps/web/src/App.tsx \
  apps/web/src/components/AppShell.tsx \
  apps/web/src/components/EditorDisclosure.tsx \
  apps/web/src/components/editorChrome.test.ts \
  apps/web/src/components/navigation.ts \
  apps/web/src/components/navigation.test.ts \
  apps/web/src/diagrams/DiagramPresence.tsx \
  apps/web/src/pages/DiagramEditorPage.tsx \
  docs/architecture/frontend-architecture.md \
  docs/design/design-system.md \
  docs/design/interaction-specifications.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md

git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "Streamline the diagram editor controls"
git push origin main
```
