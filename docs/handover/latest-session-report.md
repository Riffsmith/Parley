# Basic shape layering and fill

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. The session started on clean `main` at `17340a7`, aligned with `origin/main`. Rectangle, Ellipse, Diamond, Parallelogram, corner rounding, and connection endpoint arrowheads were already committed. The [prior report](https://github.com/riffsmith/Parley/blob/17340a7/docs/handover/latest-session-report.md) contains the arrowhead acceptance checklist.

## Implementation evidence

- The installed React Flow stacking calculation reproduced the overlap with a 240×150 outer rectangle and a 100×50 inner rectangle ordered second. Selection elevation raised the outer rectangle's z-index from 0 to 1000. With elevation disabled, both retain their original z-index on either selection and document order determines occlusion. An outline and four selected corner controls render in a pointer-transparent viewport overlay.
- Properties offers None and Solid for all geometric shapes. Solid opens the same preset and HEX/RGB controls as Border color. The empty interior of an unfilled shape passes pointer events through. The outline and label remain selectable, and the connection and resize handles retain their interaction. An ellipse keeps its existing CSS outline across fill changes. Rounded shapes reuse their existing SVG contour.
- The existing JSONB document stores a validated shape-only fill setting. Omission means Solid/Default. Fill and border patch independently. Custom picker drafts and selection are local state. The HTTP readers and realtime parser preserve fill, and saved revision previews render the same field as the live canvas. Comparison shows the Fill change.
- Read-only layering and persistence reviewers traced the installed stack and data paths. Independent integrated QA flagged the ellipse default border shade in None and a stale wrapper hit style in the local edit helper. Both were corrected. The HTTP and revision parser fixtures now exercise fill directly. Browser verification remains with the owner.

## Gate

The focused fill, border, Save, live-editor and revision suites passed **5 files and 67 tests**. The full gate passed on the isolated PostgreSQL database `parley_fill_test`. `pnpm test` passed **53 files and 752 tests**. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` and `git diff --check` passed. Vite reported the existing chunk-size notice. The database schema needed no migration.

## Owner Firefox pass

Open a disposable diagram named **Shape fill check** at `/workspaces/<workspaceId>/diagrams/<diagramId>`. Add a member through the workspace and open the same diagram in a second signed-in Firefox profile.

1. Insert a Rectangle labeled **Outer** and resize it to roughly 280×180. Insert a second Rectangle labeled **Inner** and place it fully inside, away from the outer label. Click an exposed area of Outer. Inner should stay visible while Outer's outline and corner handles appear. Select Inner and confirm the order stays the same. To check intentional occlusion, briefly move a newly added opaque rectangle over Inner and confirm it covers Inner. Delete this temporary rectangle.
2. Select Outer and use **Inspector → Properties → Fill → None**. Drag Inner within the empty interior. Select Outer by its border and resize it from a corner, keeping Inner inside. The canvas should show through the empty area and Outer's outline and label should remain visible.
3. Give Outer an **Amber** Border color and set Corner rounding to 40. In **Inspector → History**, save **Before** with Outer unfilled. Switch Outer to **Solid**, choose **Fill color → Custom color…**, enter `#12A4D9` (RGB `18, 164, 217`) and select **Apply**. Confirm Amber still outlines the shape and the rounded corners stay visible. Save **After**.
4. Verify the second profile shows the custom fill, Amber border, and final inner position. Reload and confirm they persist. Preview **Before** and **After** in History and compare them. The previews should show the captured transparent and blue interiors, and comparison should list Fill. If anything differs, share a screenshot of the affected state and note which profile showed it.

Same-side connections are the next chunk.

## Git handoff

Final branch `main`, remote `origin` (`git@github.com-personal:riffsmith/Parley.git`). The starting index and worktree were clean. The index is empty. All 30 changed paths below belong to this slice and there are no mixed files. The owner controls staging, committing and pushing.

```sh
git status --short --branch
git diff --check
git diff
git add -- \
  apps/api/src/diagrams/operations.ts \
  apps/api/src/diagrams/validation.ts \
  apps/api/test/diagrams-save.integration.test.ts \
  apps/api/test/live-editor.integration.test.ts \
  apps/api/test/revisions.integration.test.ts \
  apps/web/src/api/diagrams.test.ts \
  apps/web/src/api/diagrams.ts \
  apps/web/src/api/revisions.test.ts \
  apps/web/src/api/revisions.ts \
  apps/web/src/diagrams/DiagramProperties.tsx \
  apps/web/src/diagrams/ParleyCanvasNode.tsx \
  apps/web/src/diagrams/borderColor.test.ts \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/intents.ts \
  apps/web/src/diagrams/properties.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/shapeFill.test.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/messages.ts \
  apps/web/src/realtime/model.ts \
  apps/web/src/styles/index.css \
  docs/architecture/diagram-document.md \
  docs/architecture/realtime-protocol.md \
  docs/decisions/diagram-engine.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md \
  packages/shared/src/index.ts
git diff --cached --check
git diff --cached
git commit -m "Keep shapes in order and add fill controls"
git push origin main
```
