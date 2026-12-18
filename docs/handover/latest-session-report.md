# Manual connection bend points

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This session started with a clean `main` at `292a2a5`, aligned with `origin/main`. The owner accepted the preceding connection sides and blank basic-shape labels work; the previous report remains at [`292a2a5`](https://github.com/riffsmith/Parley/blob/292a2a5/docs/handover/latest-session-report.md). All changes below are uncommitted.

## Implementation and review

- **Route contract and persistence:** `DiagramEdge` gains optional `bendPoints`, an ordered list of 1–32 validated finite `{x, y}` points in diagram coordinates within ±1,000,000 (`diagramLimits.maxBendPoints = 32`). Shared types, API save/operation validation, web document validation, HTTP diagram/revision readers, realtime frame parsing/reducer and revision comparison all accept, clone, apply and display routes consistently. Empty, excessive, non-finite, out-of-range, malformed or extra-key points are rejected. `edge.patch` accepts a replacement list or `bendPoints: null` to clear, never includes label, color, arrowheads, endpoints or sides, and therefore preserves them. Old documents and snapshots without the field remain valid unchanged. Points live in the existing JSONB document with no migration or second write path.
- **Renderer and geometry:** `ParleySameSideEdge.tsx` now exports one unified `ParleyEdge` for both the default and `same-side` React Flow edge types. Without bend points it keeps the previous `getBezierPath` output and `sameSideEdgePath` output (including sequential same-side curves and self-loops) unchanged. With points it draws the saved order as a polyline with short horizontal endpoint lead-ins at the chosen left/right sides, preserving endpoint direction, arrowhead markers, stroke color, labels at the path midpoint and the BaseEdge selectable interaction path. Removing the final point restores the original curve. No obstacle avoidance or automatic routing was added.
- **Editing interaction:** `EdgeRouteContext` is provided only on the editable live canvas and only when `canEdit` and no revision preview is open. A selected editable connection shows small bend handles and one `+` add control per path segment (one control on the selected curve before the first bend) through React Flow's HTML label overlay. Controls insert at the segment's path-order index, not at the list end. An ordinary selection click does not edit the route. A focused handle nudges with arrow keys (8 px; Shift 1 px), removes with Delete, Backspace or double-click, and stops propagation so edge deletion is not triggered; add controls also stop Delete/Backspace. Labels stay readable and the overlay controls do not block connection handles.
- **Drag lifecycle and conflicts:** Each drag keeps a local preview session in the edge component and commits at most one route edit on pointer release. Escape, `pointercancel`, lost pointer capture, deselection, editing lock, edge deletion or a conflicting remote route change discards the preview without resurrecting the edge or overwriting the newer route. The editor page rechecks the controller's current draft (not a stale render snapshot) before enqueueing `edgeBendPointsIntent`. Coordinates come from `screenToFlowPosition`, so pan and zoom do not change saved route coordinates; moving or resizing an endpoint leaves bend points fixed in diagram space while the line reconnects to the saved sides.
- **Properties, previews and comparison:** Properties shows the edge's bend-point count and a `Clear bend points` button that sends `{ field: "bendPoints", value: null }`; node properties reject route edits. Read-only revision previews reuse the edge renderer without `EdgeRouteContext`, so captured routes render with no handles or add controls. Revision comparison reports `Bend points` with absent treated as `None`; old Before snapshots show the unmodified curve.

### Reviews actually run

No subagent spawn tool was exposed in this environment, so no independent subagent reviews ran and the three requested boundaries were performed directly by the orchestrator:

- Read-only interaction/geometry review: inspected the React Flow adapter contract, renderer, pointer/keyboard lifecycle, route geometry and CSS directly. Found and fixed final-point drag comparison against the drag base, ensured known-key validation for bend points, and confirmed add/insert order, endpoint lead-ins and protected keyboard removal.
- Read-only persistence/realtime review: traced Save, `edge.patch`/`edge.create`, API operations, web HTTP/revision parsers, realtime parser/model and revision comparison directly. Found and fixed API validation accepting an extra key inside a bend-point object; confirmed explicit `null` clear and preservation of other edge fields.
- Integrated QA: direct orchestrator checks only (typecheck, lint, format, build, focused unit/parser and PostgreSQL integration suites, full test gate on disposable databases, `git diff --check`). This is not independent QA. No browser was opened, operated or automated; UI behavior and visuals are not browser-verified.

## Gate

- Focused unit/parser regression: **4 files / 102 tests** passed (`edgeRoute.test.ts` 17 tests including insert order, move/remove/clear, invalid/excessive points, legacy/default and same-side paths, same-side arrowheads, route-only patches, Properties clear, comparison, canceled/conflicting drag helpers and selection-only control wiring, plus `diagrams.test.ts`, `revisions.test.ts` and `diagram-document.unit.test.ts`). A prior focused run of the existing edge/document/properties suites passed 8 files / 152 tests.
- PostgreSQL integration on disposable `parley_bends_test_1797623141` (created and dropped): **3 files / 56 tests** passed (`diagrams-save.integration.test.ts` 25, `live-editor.integration.test.ts` 12, `revisions.integration.test.ts` 19), covering save/reload, route-only live patch, node move with fixed bends, two-client sync, explicit clear, invalid rejection and before/after/cleared revision snapshots.
- Full gate on fresh disposable `parley_bends_full_test_1797623342` (created and dropped; development database and existing `parley_test` untouched): `pnpm test` passed **55 files / 794 tests**, up from the recorded baseline 54 files / 770 tests. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` (existing >500 kB chunk-size notice only) and `git diff --check` passed.

## Owner Firefox pass

Open a disposable diagram named **Bend points check** at `/workspaces/<workspaceId>/diagrams/<diagramId>`. Use two signed-in profiles with workspace membership on the same build. No agent has operated the browser.

1. Add two Rectangles, draw a **Left → Left** connection between them, set its Label (for example `Route`), and set **Properties → End → Arrow**. Confirm the arrow points into the target's Left handle. In **History**, save revision **Before**.
2. Zoom the canvas in or out. Select the connection; confirm bend handles and `+` controls appear only while selected and editable. Click `+` on the selected curve, then drag the new point; add a second point using a segment `+` control and drag it. Check that insertion follows the path order and that the label stays readable. With a point focused, use arrow keys and Shift+arrows to nudge it, then Delete/Backspace to remove a point without deleting the connection; add another point from the keyboard with Enter/Space. Drag one point and press **Escape** mid-drag: the route must snap back with no change.
3. While dragging, watch the second profile: it should show the last released route, not each pointer movement. After release, it should show the same committed route.
4. Move one node and resize the other. The bend points should stay fixed in diagram space while the line stays attached to the chosen Left sides with its arrowheads, color and label; the line and bend handles should remain selectable along the actual path. Check the second profile, then reload both.
5. Open **History** and preview **Before**: it must show the original unmodified curve with no bend handles. Compare Before → After and expect a `Bend points` change. Return to the live canvas and use **Properties → Clear bend points** (or remove the last point): the original curve must return, with label, color, arrowheads and sides unchanged.
6. If anything differs, report the failing step and share a screenshot of the canvas and Properties/History state.

## Git handoff

Branch: `main`. Remote: `origin` = `git@github.com-personal:riffsmith/Parley.git`. Starting and ending HEAD is `292a2a5` aligned with `origin/main`; the index was empty at session start. All **33** paths below are this session's intentional changes (21 modified code/test files, 3 new code/test files, 9 documentation files). There are no mixed pre-existing owner files and no generated, credential or environment files.

```sh
git status --short --branch
git diff --check
git diff -- \
  apps/api/src/diagrams/operations.ts \
  apps/api/src/diagrams/validation.ts \
  apps/web/src/api/diagrams.ts \
  apps/web/src/api/revisions.ts \
  apps/web/src/diagrams/DiagramProperties.tsx \
  apps/web/src/diagrams/ParleySameSideEdge.tsx \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/edgeRoute.ts \
  apps/web/src/diagrams/edgeRouteContext.ts \
  apps/web/src/diagrams/intents.ts \
  apps/web/src/diagrams/properties.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/messages.ts \
  apps/web/src/realtime/model.ts \
  apps/web/src/styles/index.css \
  packages/shared/src/index.ts
git add -- \
  apps/api/src/diagrams/operations.ts \
  apps/api/src/diagrams/validation.ts \
  apps/api/test/diagram-document.unit.test.ts \
  apps/api/test/diagrams-save.integration.test.ts \
  apps/api/test/live-editor.integration.test.ts \
  apps/api/test/revisions.integration.test.ts \
  apps/web/src/api/diagrams.test.ts \
  apps/web/src/api/diagrams.ts \
  apps/web/src/api/revisions.test.ts \
  apps/web/src/api/revisions.ts \
  apps/web/src/diagrams/DiagramProperties.tsx \
  apps/web/src/diagrams/ParleySameSideEdge.tsx \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/edgeRoute.test.ts \
  apps/web/src/diagrams/edgeRoute.ts \
  apps/web/src/diagrams/edgeRouteContext.ts \
  apps/web/src/diagrams/intents.ts \
  apps/web/src/diagrams/properties.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/messages.ts \
  apps/web/src/realtime/model.ts \
  apps/web/src/styles/index.css \
  packages/shared/src/index.ts \
  docs/architecture/diagram-document.md \
  docs/architecture/realtime-protocol.md \
  docs/decisions/diagram-engine.md \
  docs/design/interaction-specifications.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "Add manual bend points to diagram connections"
git push origin main
```
