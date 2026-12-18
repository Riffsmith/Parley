# Connection sides and basic shape labels

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. The session started on clean `main` at `6500be2`, aligned with `origin/main`. The [shape fill report](https://github.com/riffsmith/Parley/blob/6500be2/docs/handover/latest-session-report.md) retains the preceding Firefox checklist.

## Implementation and review

- A single handle on each side accepts starts and drops on the live canvas. The drag origin is the source. Same-side curves turn outside both endpoint bounds and carry the existing edge labels, markers, colors and selection hit area. Legacy edges use the existing Right → Left sides and opposite-side Bézier, including distinct-handle self-loops. The handles now align with the visible outline on rounded Diamonds and the right side of polygon shapes, so those attachments can shift slightly on old diagrams.
- The existing Save and `edge.create` paths persist the chosen sides in the JSONB document and reject any provided value outside `left` and `right`. Moving, resizing or editing an arrowhead preserves the stored sides. The read-only revision preview uses the same adapter, and comparison reports changes to Source side and Target side.
- New Rectangle, Ellipse, Diamond and Parallelogram nodes store empty labels. Clearing Label removes visible text on the canvas and in subsequently captured revisions. The type still names an unlabeled shape to assistive technology. Explicit saved labels, including “Rectangle”, keep their text.
- The read-only handle/interaction review verified React Flow Loose mode, drag direction, handle measurement, shape hit testing and existing keyboard support. The read-only data/realtime review traced validation and persistence in Save, socket operations and revision snapshots. Independent integrated QA reproduced clipping on staggered endpoints and an abrupt path change near alignment. Follow-up QA confirmed both fixes and identified a large Parallelogram case. QA confirmed the final curve clears the large Parallelogram by using the endpoint bounds.

## Gate

The focused regressions passed **18 files / 276 tests**. The full gate passed on isolated PostgreSQL database `parley_endpoints_test`. `pnpm test` passed **54 files / 770 tests**, up from 53 files / 752 tests. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` passed. Vite reported the existing chunk-size notice. Firefox verification remains with the owner.

## Owner Firefox pass

Open a disposable diagram named **Connection sides check** at `/workspaces/<workspaceId>/diagrams/<diagramId>`. Open the same diagram in a second signed-in profile with workspace membership.

1. Add a Rectangle, Ellipse, Diamond and Parallelogram. Confirm all four are visibly blank. Spread them out vertically. Set the Rectangle to **Fill → None** and give the Diamond some **Corner rounding**.
2. Drag Rectangle Left → Ellipse Left, Diamond Right → Parallelogram Right, then Parallelogram Right → Ellipse Left. Each line should attach at the handles you chose. The first two curves should turn out from the shapes where there is room.
3. Select the first line and set **Properties → End → Arrow**. Confirm the arrow points into the Ellipse's Left handle. Move the Ellipse across the Rectangle and resize it. The lines and arrow should stay on their chosen sides. Check the second profile, reload and check again.
4. Enter **Rectangle** in the Rectangle's Label and press Enter. Confirm it appears, then clear the field and press Enter. Check that the Rectangle is blank in both profiles and after reload. In **History**, save and preview a revision. Expect the same attachment sides, arrow and blank shapes. If something differs, share a screenshot and the failing step.

Bend points are the next chunk.

## Git handoff

The branch is `main` and `origin` is `git@github.com-personal:riffsmith/Parley.git`. The starting index and worktree were clean. The index is empty. All 31 paths below belong to this session, with no mixed files.

```sh
git status --short --branch
git diff --check
git diff
git add -- \
  apps/api/src/diagrams/validation.ts \
  apps/api/test/diagrams-save.integration.test.ts \
  apps/api/test/live-editor.integration.test.ts \
  apps/api/test/revisions.integration.test.ts \
  apps/web/src/api/diagrams.test.ts \
  apps/web/src/api/diagrams.ts \
  apps/web/src/api/revisions.test.ts \
  apps/web/src/api/revisions.ts \
  apps/web/src/diagrams/DiagramRevisionPreview.tsx \
  apps/web/src/diagrams/ParleyCanvasNode.tsx \
  apps/web/src/diagrams/ParleySameSideEdge.tsx \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/edgeSides.test.ts \
  apps/web/src/diagrams/palette.test.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/shapeGeometry.test.ts \
  apps/web/src/diagrams/shapeGeometry.ts \
  apps/web/src/diagrams/stencils.test.ts \
  apps/web/src/diagrams/stencils.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/messages.ts \
  docs/architecture/diagram-document.md \
  docs/architecture/realtime-protocol.md \
  docs/decisions/diagram-engine.md \
  docs/design/interaction-specifications.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md \
  packages/shared/src/index.ts
git diff --cached --check
git diff --cached
git commit -m "Choose connection sides and start shapes without labels"
git push origin main
```
