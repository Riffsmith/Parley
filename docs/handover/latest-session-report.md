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
