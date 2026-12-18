# Connection endpoint arrowheads

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This focused session adds endpoint arrowheads to existing Parley connections only. It adds no bend points, custom SVG uploads, new edge types, UML semantics, dependency, migration or second live write path. Existing connections and old snapshots remain without arrowheads until explicitly edited. No browser was operated or automated; all evidence is static source, unit/parser tests, API/PostgreSQL integration tests and build output.

## Changes

- **Contract and rendering:** `DiagramEdge` gains optional `startArrowhead` and `endArrowhead` values (`"none"` or `"arrow"`). Absent means None. `edge.patch` accepts either field, or `null` to clear. React Flow's built-in closed-arrow markers render at the source (Start) and target (End) endpoints through the existing default edge path, so markers follow curves and self-loops, keep the existing label and selection hit area, and use the edge's existing stroke color (preset token color or the default border-control color). Changing line color refreshes marker color.
- **Properties controls:** For a single selected connection, Properties shows labeled `Start` and `End` native selects, each with `None` and `Arrow`, plus the helper `Start is the source; End is the target.` They are hidden for nodes and multiple selections. Changing one end sends one `edge.patch` carrying only that field and preserves the other end, label, color and endpoints.
- **Validation and persistence:** Shared/API/web document validation, HTTP diagram and revision parsers, realtime frame/model handling and API operation validation accept only `none` or `arrow` (or `null` clear in patches) and reject invalid values. The fields travel through the existing validated Save and live `edge.create`/`edge.patch` paths inside the JSONB document; no migration was needed. Revision comparison reports `Start arrowhead` / `End arrowhead` changes and treats absent as `None`, so old snapshots compare and render unchanged.

## Confirmed automated verification

- Focused unit/parser run passed **9 files / 209 tests**, including new `edgeArrowheads.test.ts` (12 tests: legacy defaults, all four combinations and round-trip, marker colors, color-change marker refresh, one-end-only edits, invalid/unsupported rejects, intents, save/realtime validation, live model, comparison, Properties markup, node hide).
- PostgreSQL integration run passed **3 files / 47 tests** on disposable `parley_test_arrows`: `diagrams-save.integration.test.ts` (22, including setting each end, preserving the other end/label/color, clearing one end, invalid rejection and Save/reload), `live-editor.integration.test.ts` (9, including two signed-in editors independently syncing start/end arrowheads, color preservation, clearing one end, reload match and all four combinations across profiles), `revisions.integration.test.ts` (16, including Before/After arrowhead snapshots, old snapshots staying without arrowheads and later edits not mutating snapshots).
- Full gate passed: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` **52 files / 744 tests** on fresh disposable `parley_test_arrows` (dropped afterward; prior baseline 51 files / 725 tests), `pnpm build` (existing Vite >500 kB React Flow chunk notice only) and `git diff --check`.
- Not checked here: rendered marker appearance and direction on straight, curved and self-loop connections, label/handle/hit-area preservation, selected-edge appearance, narrow screens and two-profile live display in Firefox. No agent operated or automated a browser.

## Review limit

Runtime subagent spawning is unavailable in this harness (no spawn tool is exposed), so the requested read-only interaction review, read-only data/realtime review and independent post-integration QA could not be delegated. The orchestrator performed direct source/test integration review; this is not independent QA. No browser was operated.

## Owner Firefox checklist

Use a disposable shared diagram and two signed-in profiles on the same build.

1. **Yes/No decision branch:** Open a diagram with a Diamond decision and two labeled connections (Yes and No). Select each connection and use Properties → Start / End to try None/Arrow on each end, including all four combinations across the two connections. Confirm markers point outward at the correct source/target endpoints, follow curved lines, and keep the existing label, handles and selection hit area. Check a self-loop connection too if present.
2. **Plain network link:** Select an ordinary network connection, set Start Arrow and End Arrow, change Line color and confirm both arrowheads match the new edge color and the line remains otherwise unchanged. Clear one end with None and confirm the other end, label, color and endpoints are preserved.
3. **Persistence and sync:** Confirm the final arrowheads appear after reload and in the second signed-in profile, and that changing one end in one profile does not erase the other end, label or color in the other profile.
4. **Legacy and revisions:** Open an older diagram/revision without arrowheads and confirm its connections still appear with no arrowheads. Capture Before, add arrowheads, capture After, compare Before → After and confirm the Start/End arrowhead changes are listed; confirm the Before preview stays unchanged without arrowheads.

## Git handoff

Observed initial state for this session: branch `main`, aligned with `origin/main` (0 ahead, 0 behind); push remote `git@github.com-personal:riffsmith/Parley.git`. The worktree already contained the uncommitted Diamond/Parallelogram + Corner rounding slice and handover edits from the preceding session, plus pre-existing untracked `frontend-research.md`. No agent staged, committed, pushed, created a branch/worktree or discarded changes.

- **This session's new paths:** `apps/web/src/diagrams/edgeArrowheads.ts`, `apps/web/src/diagrams/edgeArrowheads.test.ts`.
- **Mixed code/test paths (this arrowheads session plus the previous uncommitted shapes/rounding slice):** `packages/shared/src/index.ts`, `apps/api/src/diagrams/validation.ts`, `apps/api/src/diagrams/operations.ts`, `apps/api/test/diagram-document.unit.test.ts`, `apps/api/test/diagrams-save.integration.test.ts`, `apps/api/test/live-editor.integration.test.ts`, `apps/api/test/revisions.integration.test.ts`, `apps/web/src/api/diagrams.ts`, `apps/web/src/api/diagrams.test.ts`, `apps/web/src/api/revisions.ts`, `apps/web/src/api/revisions.test.ts`, `apps/web/src/diagrams/document.ts`, `apps/web/src/diagrams/properties.ts`, `apps/web/src/diagrams/intents.ts`, `apps/web/src/diagrams/DiagramProperties.tsx`, `apps/web/src/diagrams/revisionComparison.ts`, `apps/web/src/realtime/messages.ts`, `apps/web/src/realtime/model.ts`.
- **Pre-existing uncommitted paths from the shapes/rounding session (not changed by arrowheads):** `apps/web/src/diagrams/ParleyCanvasNode.tsx`, `apps/web/src/diagrams/palette.ts`, `apps/web/src/diagrams/palette.test.ts`, `apps/web/src/diagrams/stencils.ts`, `apps/web/src/diagrams/stencils.test.ts`, `apps/web/src/pages/DiagramEditorPage.tsx`, `apps/web/src/styles/index.css`, new `apps/web/src/diagrams/shapeGeometry.ts`, `shapeGeometry.test.ts`, `roundingControl.ts`, `cornerRounding.test.ts`.
- **Mixed handover docs (both sessions):** `docs/handover/latest-session-report.md`, `docs/handover/development-handover.md`, `docs/handover/known-issues.md`, `docs/handover/project-status.md`, `docs/implementation/task-breakdown.md`.
- **Exclude unless the owner opts in:** untracked `frontend-research.md`. Never stage `.env`, credentials, generated `dist/` output or screenshots.

The command below stages both uncommitted slices together, since mixed code files contain both sessions' changes. A separate arrowheads-only commit would require owner hunk selection in the mixed paths.

```bash
git status --short --branch
git diff --check
git diff
git ls-files --others --exclude-standard
git remote get-url --push origin
git rev-list --left-right --count HEAD...origin/main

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
  apps/web/src/diagrams/ParleyCanvasNode.tsx \
  apps/web/src/diagrams/cornerRounding.test.ts \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/edgeArrowheads.test.ts \
  apps/web/src/diagrams/edgeArrowheads.ts \
  apps/web/src/diagrams/intents.ts \
  apps/web/src/diagrams/palette.test.ts \
  apps/web/src/diagrams/palette.ts \
  apps/web/src/diagrams/properties.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/roundingControl.ts \
  apps/web/src/diagrams/shapeGeometry.test.ts \
  apps/web/src/diagrams/shapeGeometry.ts \
  apps/web/src/diagrams/stencils.test.ts \
  apps/web/src/diagrams/stencils.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/messages.ts \
  apps/web/src/realtime/model.ts \
  apps/web/src/styles/index.css \
  packages/shared/src/index.ts \
  docs/handover/latest-session-report.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md

git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "Add shapes, corner rounding, and connection arrowheads"
git push origin main
```

---

# Diamond and Parallelogram shapes with Corner rounding

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This focused session adds Diamond and Parallelogram to the existing Shapes & text group and a Corner rounding slider in Properties for Rectangle, Diamond and Parallelogram. It adds no new category, decision-tree mode, automatic branches, layout engine, database migration, dependency or second live write path. Existing edge labels still express Yes/No. No browser was operated or automated; all evidence is static markup, source assertions, unit, API/PostgreSQL integration and build output, not live browser interaction.

## Changes

- **Shapes:** `DiagramShapeVariant` now includes `diamond` and `parallelogram`. The Shapes & text picker lists Rectangle, Ellipse, Diamond and Parallelogram with distinct icons (Diamond uses the lucide glyph; Parallelogram uses a custom inline outline SVG). The Properties shape selector switches an editable shape among all four without changing ID, label, size, border color or connections. `shapeGeometry.ts` owns pure validation, outline paths and handle anchors; `ParleyCanvasNode.tsx` draws real SVG polygon outlines for Rectangle/Diamond/Parallelogram (custom stroke color included), keeps labels padded/legible, places handles on the visible outline (Parallelogram handles follow the slanted edge midpoints), and preserves dragging, corner resizing, Ellipse/Text/device rendering and mixed diagrams.
- **Rounding contract and validation:** Optional integer `cornerRounding` (0–100, 0 sharp) is accepted on shape nodes only and rejected on Ellipse and non-shape nodes at shared/API/web document, HTTP parser, revision snapshot parser and realtime message/model boundaries. API node save/operation validation accepts `cornerRounding` on `node.patch` as an integer or `null`; rounding updates clear for `null` or `shape: "ellipse"`. No database migration was needed because the value stays inside the existing JSONB document.
- **Slider and preview:** Properties shows a labeled, keyboard-accessible range slider with visible current value for Rectangle, Diamond and Parallelogram only, hidden for Ellipse and non-shapes. `roundingControl.ts` is a pure pointer/keyboard/cancel state machine: pointer drag previews locally and commits once on completed adjustment, Escape/cancel discards, target change or disappearance discards, and keyboard adjustment commits predictably. `DiagramEditorPage.tsx` applies the local preview only to the matching selected canvas node, clears it when stored state catches up or target/lock/preview changes, and reuses the existing live `node.patch` path and local Save path. Concurrent label/size edits are preserved because patches carry only changed fields. Switching to Ellipse emits clearing intent and serialization omits rounding.
- **Legacy and revisions:** Legacy documents and snapshots without the field render sharp (0) and remain valid. Revision previews render the stored shape/rounding via the existing adapter; comparison includes Diamond/Parallelogram labels and adds a `Corner rounding` field when both nodes are shapes (Ellipse normalizes to 0). Old revision snapshots remain unchanged and sharp.

## Confirmed automated verification

- Unit/parser focused run passed **12 files / 252 tests**, including `cornerRounding.test.ts` (15 tests), `shapeGeometry.test.ts` (9), updated `palette.test.ts`/`stencils.test.ts`, `properties`, `document`, `revisionComparison`, `liveEditor`, `client`, HTTP diagram/revision parsers and `diagram-document.unit.test.ts` (27).
- PostgreSQL integration run passed **3 files / 44 tests** on disposable `parley_test_shapes_rounding`: `diagrams-save.integration.test.ts` (21, including save/reload Diamond/Parallelogram/rounding, concurrent rounding+label preservation, invalid rounding/ellipse rejection, ellipse switch clearing), `live-editor.integration.test.ts` (8, including two signed-in editors syncing Diamond/Parallelogram, Yes edge, rounding 60/25, reload match and Ellipse switch clearing), `revisions.integration.test.ts` (15, including Before/After shape/rounding snapshots, later edits leaving old snapshots unchanged and old snapshot sharp rectangle).
- Full gate passed: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` **51 files / 725 tests** on fresh disposable `parley_test_shapes_rounding` (dropped afterward; prior baseline 49 files / 692 tests), `pnpm build` (existing Vite >500 kB React Flow chunk notice only) and `git diff --check`.
- Not checked here: rendered canvas geometry, pointer-drag slider feel, keyboard slider focus/arrow behavior, two-profile live display, revision comparison presentation, custom border rendering, handle alignment and narrow/small-shape appearance in Firefox. No agent operated or automated a browser.

## Review limit

Runtime subagent spawning is unavailable in this harness (no spawn tool is exposed), so the requested read-only shape/rendering review, read-only persistence/realtime review and independent post-integration QA could not be delegated. The orchestrator performed direct source/test integration review; this is not independent QA. No browser was operated.

## Owner Firefox checklist

Use a disposable shared diagram and two signed-in profiles on the same build.

1. **Draw shapes:** Open Add element → Shapes & text. Confirm Diamond and Parallelogram have distinct icons and add real canvas outlines. Draw a Diamond for a decision with labeled Yes/No connections (one Yes, one No) and a Parallelogram for an input/output branch. Confirm labels stay legible and handles align to the visible outline while resizing and while shapes are small/narrow.
2. **Rounding:** Select the Diamond, Rectangle and Parallelogram in Properties. Confirm the labeled Corner rounding slider appears with its value visible and 0 gives sharp corners; try 0, a midpoint and maximum rounding. Resize a rounded shape small/narrow at maximum rounding and confirm the outline stays valid. Confirm Ellipse and device/Text nodes do not show the slider. Try a custom border color and confirm the stroke rounds with the outline.
3. **Pointer and keyboard:** Drag the slider and confirm the outline previews during movement and settles as one committed change (no intermediate version churn). Use keyboard arrows/Home/End on the slider and confirm preview/commit behavior. Change target mid-drag or make the target disappear and confirm no stale preview applies to another node.
4. **Persistence and sync:** Set nonzero rounding and confirm the final value appears after reload and in the second signed-in profile, along with the Diamond, Parallelogram, Yes/No connections and custom border. Save and reopen; switch the shape to Ellipse and confirm the saved document has no rounding leak on reload.
5. **Revisions:** Capture Before, then change a shape and add nonzero rounding and capture After. Compare Before → After and confirm the shape/rounding change is identified. Open the Before revision preview and confirm it still shows the original sharp corners; older snapshots remain unchanged.

## Git handoff

Initial state: branch `main` at `3272ff9`, aligned with `origin/main` (0 ahead, 0 behind); push remote `git@github.com-personal:riffsmith/Parley.git`. Only pre-existing untracked `frontend-research.md` existed before this session. No agent staged, committed, pushed, created a branch/worktree or discarded changes. Code/test paths were clean at session start and are not mixed with earlier uncommitted slices.

- **This session's new paths:** `apps/web/src/diagrams/cornerRounding.test.ts`, `apps/web/src/diagrams/roundingControl.ts`, `apps/web/src/diagrams/shapeGeometry.test.ts`, `apps/web/src/diagrams/shapeGeometry.ts`.
- **This session's modified paths:** `apps/api/src/diagrams/operations.ts`, `apps/api/src/diagrams/validation.ts`, `apps/api/test/diagram-document.unit.test.ts`, `apps/api/test/diagrams-save.integration.test.ts`, `apps/api/test/live-editor.integration.test.ts`, `apps/api/test/revisions.integration.test.ts`, `apps/web/src/api/diagrams.test.ts`, `apps/web/src/api/diagrams.ts`, `apps/web/src/api/revisions.test.ts`, `apps/web/src/api/revisions.ts`, `apps/web/src/diagrams/DiagramProperties.tsx`, `apps/web/src/diagrams/ParleyCanvasNode.tsx`, `apps/web/src/diagrams/document.ts`, `apps/web/src/diagrams/intents.ts`, `apps/web/src/diagrams/palette.test.ts`, `apps/web/src/diagrams/palette.ts`, `apps/web/src/diagrams/properties.ts`, `apps/web/src/diagrams/revisionComparison.ts`, `apps/web/src/diagrams/stencils.test.ts`, `apps/web/src/diagrams/stencils.ts`, `apps/web/src/pages/DiagramEditorPage.tsx`, `apps/web/src/realtime/messages.ts`, `apps/web/src/realtime/model.ts`, `apps/web/src/styles/index.css`, `packages/shared/src/index.ts`.
- **Handover docs updated by this session:** `docs/handover/latest-session-report.md`, `docs/handover/development-handover.md`, `docs/handover/known-issues.md`, `docs/handover/project-status.md`, `docs/implementation/task-breakdown.md`.
- **Exclude unless the owner opts in:** untracked `frontend-research.md`. Never stage `.env`, credentials, generated `dist/` output or screenshots.

The staging command below stages only this session's shapes/rounding slice and handover docs. It excludes `frontend-research.md`.

```bash
git status --short --branch
git diff --check
git diff
git ls-files --others --exclude-standard
git remote get-url --push origin
git rev-list --left-right --count HEAD...origin/main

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
  apps/web/src/diagrams/ParleyCanvasNode.tsx \
  apps/web/src/diagrams/cornerRounding.test.ts \
  apps/web/src/diagrams/document.ts \
  apps/web/src/diagrams/intents.ts \
  apps/web/src/diagrams/palette.test.ts \
  apps/web/src/diagrams/palette.ts \
  apps/web/src/diagrams/properties.ts \
  apps/web/src/diagrams/revisionComparison.ts \
  apps/web/src/diagrams/roundingControl.ts \
  apps/web/src/diagrams/shapeGeometry.test.ts \
  apps/web/src/diagrams/shapeGeometry.ts \
  apps/web/src/diagrams/stencils.test.ts \
  apps/web/src/diagrams/stencils.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/messages.ts \
  apps/web/src/realtime/model.ts \
  apps/web/src/styles/index.css \
  packages/shared/src/index.ts \
  docs/handover/latest-session-report.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md

git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "Add Diamond and Parallelogram shapes with corner rounding"
git push origin main
```

---

# Auth screen visual polish

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This pass gives `/login` and `/register` one shared auth surface and focused accessibility fixes. It does not change workspace/editor screens, auth behavior, API, validation rules, session handling or route destinations. No new dependency, font, image asset, animation, CSS token or auth method was added. No browser was operated, automated or screenshotted; all automated evidence is Node-rendered static markup, source assertions, database integration tests and build output, not live browser interaction.

## Changes

- `apps/web/src/components/AuthLayout.tsx` now renders one `main` with fluid gutters (`px-4 py-8 sm:px-6 sm:py-12`) and one white `parley-card` column (`max-width: 432px`, `p-6 sm:p-8`) containing the Parley wordmark, heading, subtitle, form and route-switch link. The separate top header and 880px brand bar are removed. `min-h-dvh` with no fixed height or overflow clipping lets the document scroll when space is short or the on-screen keyboard opens. There is no illustration column, grid split or stretched form.
- The brand row uses a small static inline-SVG node-and-connector motif (four rounded editor-style nodes with fine connectors, `text-accent`, `fill-accent-soft` and `fill-surface-panel`) hidden with `aria-hidden="true"` and `focusable="false"`, with no title, no animation and no image/font dependency. It replaces the boxed Network icon and stays secondary to the form. Both routes keep `Log in` / `Create account` as full-width primary actions and keep an obvious link to the other route.
- The register explanatory line is shortened to "Set up access to network and architecture reviews." Login keeps "Continue your technical review."
- `apps/web/src/components/TextField.tsx` fixes a dangling `aria-describedby` helper reference when an error hides the helper; only message IDs that are rendered are referenced. Field error/helper text adds `break-words`, and `FormAlert` adds `break-words` to its message. Labels, input types, autocomplete/inputMode, paste behavior, password toggle wiring, validation copy, pending/duplicate-submit guards and error association order are unchanged. Shared dialogs keep their normal visual state; only error/helper wrapping and the hidden-helper description ID change.
- No auth context, API, router destination, `App` route mapping or workspace/editor source was changed.

## Confirmed automated verification

- Focused `apps/web/src/pages/authPages.test.ts` passed **9 tests**. The combined focused auth/router run passed **3 files / 19 tests** (`authPages` 9, `auth/api` 3, `router` 7). Tests render both pages with `renderToStaticMarkup` and check the single shared card column, DOM order, decorative hidden motif, labels/autocomplete/keyboard order, password toggle `type="button"` with changing accessible name, `aria-pressed`/`aria-controls` and source confirmation that it cannot submit or clear the value, error/helper IDs and wrapping, FormAlert wrapping, existing safe copy, pending guards, action labels, route links and existing `App` destinations.
- Full `pnpm test` passed **49 files / 692 tests** on a fresh disposable PostgreSQL database `parley_auth_ui_test`, created for the run and dropped afterward. The prior baseline was 48 files / 683 tests; this session adds 9 tests. The real-PostgreSQL authentication integration suite passed (19 tests), including registration, login, session, logout, origin/CSRF and rate-limit checks.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build` (existing Vite >500 kB React Flow chunk notice only) and `git diff --check` passed. The built CSS contains `fill-surface-panel`, `fill-accent-soft` and the 432px `.parley-card` rule.
- Checked by static markup/source/build/tests only, not in a browser: card column width and padding, fluid gutters, natural document scrolling, no clipping/overflow at narrow width or 200% zoom, real focus-ring rendering and order, actual password toggle click behavior, password-manager autofill, paste support, on-screen keyboard behavior, invalid-submit rendering, successful registration/login navigation and error wrapping in rendered Firefox. No DOM testing library exists in the repo. `git diff` confirmed the auth change set does not touch workspace/editor, API, validation, session or routing source.

## Review limit

Runtime subagent spawning is unavailable in this harness (no spawn tool is exposed), so the three requested subagents (read-only visual/layout review, read-only form/auth behavior review and independent post-integration QA) could not be used. The orchestrator performed direct read-only source/markup review before and after integration; this is not independent QA. The repository `frontend-design` skill and the form/focus guidance in `docs/design/design-system.md` were loaded before editing.

## Owner Firefox checklist

Use disposable account details only. Do not capture real credentials in screenshots or logs.

1. **Desktop (e.g. 1440×900):** Open `/login` and `/register` in Firefox. Confirm one restrained white card column (roughly 432px wide) holds the Parley wordmark and small blue node motif, heading, one short explanatory line, form and route-switch link. Confirm the motif is secondary/static, the primary action is `Log in` or `Create account`, the link to the other route is obvious, and focus rings on inputs, the eye button, the primary button and the link are fully visible. Confirm there is no large empty illustration column and no stretched form.
2. **Narrow width (e.g. 390×844) and 200% zoom:** Confirm fluid gutters, no page-wide horizontal scroll, and that the form scrolls naturally when vertical space is short or the on-screen keyboard opens. Submit invalid fields and trigger long helper/error text; confirm messages stay next to their fields and wrap without clipping or overflow.
3. **Keyboard and password visibility:** From the address bar, Tab through `/login`: email, password, Show/Hide password button, `Log in`, then `Create an account`. Press Enter on `Create an account` to switch to `/register`; Tab through Name, Email, Password, Show/Hide password button, `Create account`, then `Log in`, and switch back. Type a disposable password, toggle visibility with Enter/Space and confirm the accessible name changes and the password remains; confirm the form does not submit and focus stays visible.
4. **Invalid submit:** Submit empty or invalid values on both routes; confirm field errors are adjacent, `Check the highlighted fields.` appears, inputs keep their values and nothing clips or overflows. Try wrong credentials with a disposable account and confirm the generic server copy `Invalid email or password.` appears without revealing account existence. Do not include real credentials in screenshots or logs.
5. **Register and log in:** Register a disposable account on `/register`; confirm success lands on the existing destination (`/workspaces` or an existing safe return path). Sign out, log in on `/login` with the same disposable account and confirm it lands on the existing destination. Check the pending spinner/label and duplicate-submit protection during slow requests.

## Git handoff

Initial state: branch `main` at `bcd05dd`, aligned with `origin/main` (0 ahead, 0 behind); push remote `git@github.com-personal:riffsmith/Parley.git`. No agent staged, committed, pushed, created a branch/worktree or discarded changes. The worktree already contained uncommitted browsing shell/index, workspace detail and cross-route hardening slices when this session began.

- **This session's new path:** `apps/web/src/pages/authPages.test.ts`.
- **This session's modified paths (clean at session start):** `apps/web/src/components/AuthLayout.tsx`, `apps/web/src/components/FormAlert.tsx`, `apps/web/src/components/TextField.tsx`, `apps/web/src/pages/RegisterPage.tsx`, `apps/web/src/styles/index.css`.
- **Mixed files (this session plus earlier uncommitted slices):** `docs/handover/latest-session-report.md`, `docs/handover/development-handover.md`, `docs/handover/known-issues.md`, `docs/handover/project-status.md`, `docs/implementation/task-breakdown.md`. The previous report is preserved below the new report in the latest report file.
- **Earlier uncommitted paths (not changed by this session):** `apps/web/src/components/AddMemberDialog.tsx`, `apps/web/src/components/AppShell.tsx`, `apps/web/src/components/ConfirmDialog.tsx`, `apps/web/src/components/CreateDiagramDialog.tsx`, `apps/web/src/components/CreateWorkspaceDialog.tsx`, `apps/web/src/components/DiagramsSection.tsx`, `apps/web/src/components/EditorDisclosure.tsx`, `apps/web/src/components/EditorWorkspaceNavigation.tsx`, `apps/web/src/components/MembersSection.tsx`, `apps/web/src/components/WorkspaceRegister.tsx`, `apps/web/src/components/browsingShell.test.ts`, `apps/web/src/components/dialogFocus.ts`, `apps/web/src/components/navigation.test.ts`, `apps/web/src/pages/DiagramEditorPage.tsx`, `apps/web/src/pages/WorkspaceDetailPage.tsx`, `apps/web/src/pages/WorkspacesPage.tsx`, `apps/web/src/pages/workspaceDetail.test.ts`, `apps/web/src/pages/workspacesIndex.test.ts`, `apps/web/src/router.tsx`, `apps/web/src/router.test.ts`, `docs/architecture/frontend-architecture.md`, `docs/design/interaction-specifications.md`.
- **Exclude unless the owner opts in:** untracked `frontend-research.md`. Never stage `.env`, credentials, generated `dist/` output or screenshots.

The combined staging command covers all uncommitted slices. A separate auth-only commit requires owner hunk selection in the mixed documentation files; the code paths for this auth pass are separable from the earlier code paths.

```bash
git status --short --branch
git diff --check
git diff
git ls-files --others --exclude-standard
git remote get-url --push origin
git rev-list --left-right --count HEAD...origin/main

git add -- \
  apps/web/src/components/AddMemberDialog.tsx \
  apps/web/src/components/AppShell.tsx \
  apps/web/src/components/AuthLayout.tsx \
  apps/web/src/components/ConfirmDialog.tsx \
  apps/web/src/components/CreateDiagramDialog.tsx \
  apps/web/src/components/CreateWorkspaceDialog.tsx \
  apps/web/src/components/DiagramsSection.tsx \
  apps/web/src/components/EditorDisclosure.tsx \
  apps/web/src/components/EditorWorkspaceNavigation.tsx \
  apps/web/src/components/FormAlert.tsx \
  apps/web/src/components/MembersSection.tsx \
  apps/web/src/components/TextField.tsx \
  apps/web/src/components/WorkspaceRegister.tsx \
  apps/web/src/components/browsingShell.test.ts \
  apps/web/src/components/dialogFocus.ts \
  apps/web/src/components/navigation.test.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/pages/RegisterPage.tsx \
  apps/web/src/pages/WorkspaceDetailPage.tsx \
  apps/web/src/pages/WorkspacesPage.tsx \
  apps/web/src/pages/authPages.test.ts \
  apps/web/src/pages/workspaceDetail.test.ts \
  apps/web/src/pages/workspacesIndex.test.ts \
  apps/web/src/router.test.ts \
  apps/web/src/router.tsx \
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
git commit -m "Polish auth and workspace browsing screens"
git push origin main
```

---

# Previous session report: Cross-route accessibility and state hardening

Status `IMPLEMENTED_AWAITING_USER_VERIFICATION`. This session audited the uncommitted browsing redesign across All workspaces → workspace detail → diagram editor return. It fixes four source-verified defects and adds focused regression tests. No API, database, socket, shared contract, dependency, CSS token, layout redesign or editor feature was changed. No browser was operated and no screenshot was available; owner Firefox verification remains pending. Confirmed automated results are kept separate from pending owner checks.

## Findings and fixes

- **Index register had a nested second border.** `WorkspacesPage` wrapped loading/error/empty/ready in the shared bordered container, while `WorkspaceRegister` still rendered its own bordered rounded `<ul>`, so the ready list showed two borders. `WorkspaceRegister` now renders a plain list inside the shared container; one outer border and radius remain, and first/last row rounding still matches. Regression assertions check that ready index markup has exactly one bordered container and that the register adds none.
- **Dangling `aria-labelledby` on detail loading/error.** `WorkspaceDetailPage` always referenced `workspace-heading`, but only the ready heading carried that id. Loading now renders a hidden `Workspace` heading with the id, and the error `Workspace unavailable` heading carries it. Regression assertions cover loading markup and the error source.
- **Dialog focus had no fallback when the opener disappeared.** `CreateWorkspaceDialog`, `CreateDiagramDialog`, `AddMemberDialog` and `ConfirmDialog` restored focus only to the opener. New `apps/web/src/components/dialogFocus.ts` chooses the connected opener, then a connected fallback. The four dialogs accept an optional fallback ref. `WorkspacesPage`, `WorkspaceDetailPage` (through `MembersSection`/`DiagramsSection`) and `DiagramEditorPage` pass the page heading as the visible fallback; the index heading gained `tabIndex={-1}` so it can receive focus. Normal cancel still returns to the opener. Regression tests cover the pure choice and the wiring.
- **Narrow editor Workspaces sheet clipped focus outlines.** The sheet list scroll container had no padding, so a row link's outline plus offset was clipped at the scroll edges. It now has `p-1` inside the scroll container, which leaves room for the outline without changing the visual hierarchy. A regression assertion covers the class.

## Confirmed automated verification

- Focused suites passed **6 files / 48 tests** (`workspaceDetail` 13, `workspacesIndex` 8, `browsingShell` 4, `router` 7, `editorChrome` 5, `navigation` 11). They cover the four fixes plus browsing, router and editor regressions.
- Full `pnpm test` passed **48 files / 683 tests** on a fresh disposable PostgreSQL database `parley_hardening_test`, which was dropped afterwards. The prior recorded baseline was 48 files / 680 tests; this session adds 3 tests.
- `pnpm typecheck` (run after the final code edits), `pnpm lint`, `pnpm format:check` (after documentation updates), `pnpm build` (existing Vite >500 kB React Flow chunk notice only) and `git diff --check` passed.
- Verified by source and rendered markup only, not in a browser: one native link per workspace/diagram row and native Enter/Ctrl+click forwarding in `Link`; `aria-current="page"` only on the index; Members disclosure before Diagrams, with a plain summary and collapsed content out of tab order; independent section loading/error/Retry state; owner-only `Add member`; dialog open focus, pending protection, draft retention and confirmed navigation; role/account isolation and 401 paths unchanged; wrapping classes for long names and emails; Account popover width clamp and right alignment without `max-w-full`; visible focus classes and the global focus rule; no skipped focus ring clipping in the browsing routes after the sheet fix. No skip link exists in the app, so there was nothing to test there; none was added.
- Not verified here: native Firefox event behavior, rendered geometry and wrapping at 1440×900, 390×844 and 200% zoom, real focus-ring visibility, Network request blocking and the guarded editor return interaction. No agent operated or automated a browser.

## Review limit

Runtime subagent spawning is unavailable in this harness (no spawn tool is exposed), so the requested read-only responsive/keyboard review, read-only request/auth/routing review and independent post-integration QA were performed directly by the orchestrator. This is not independent QA. The repository `frontend-design` skill and the React Flow accessibility reference were loaded before changes.

## Owner Firefox checklist

Use a disposable shared workspace, one long diagram title, and the existing owner and member profiles. No new large fixture or screenshots are required unless a visual failure needs evidence; redact any account details if you capture one.

1. **Keyboard and zoom:** Open `/workspaces` at 1440×900, 390×844 and desktop 200% zoom. Confirm one visible `New workspace` action, one outer register border with no nested border, wrapping long names, readable access/date labels, no clipped focus ring and no page-wide horizontal scroll. Tab through: brand, Account, `All workspaces` (announced current only on the index), `New workspace`, then one stop per workspace row. Press Enter on a row and Ctrl+click on another row to open a new tab.
2. **Workspace detail:** Open the shared workspace as owner and as member. Confirm the compact header, `Back to All workspaces`, role text, real Updated date and wrapping long workspace name. Confirm `Members` is collapsed, sits before Diagrams and comes before diagram rows in tab order; open it with Enter or Space. In the member profile confirm `Add member` is absent. In the owner profile open `Add member`, check input focus and cancel/Escape focus return; confirm long member names and emails wrap.
3. **Dialog fallback:** No normal browsing action removes a dialog opener while the dialog is open, so the new fallback is defensive and source-tested only. Optionally confirm focus still lands on the opener after Cancel or Escape in each create/add dialog.
4. **Independent section failures:** In Firefox Network, reload the detail page and identify the actual member-list and diagram-list collection GET URLs from the live requests (expected `/api/workspaces/<workspaceId>/members` and `/api/workspaces/<workspaceId>/diagrams`). Block one exact URL at a time and reload. Confirm the other section still loads and works. Remove the block before pressing the affected section's Retry. Clear every block before testing any write action. Confirm Retry reloads only the failed section.
5. **Writes and permissions:** Create a workspace or diagram normally; optionally repeat with a blocked request to confirm the draft remains, one POST is sent and retry works. Confirm only the owner sees `Add member`, and the create dialogs prevent duplicate submits.
6. **Editor return:** Open a diagram from the detail page, use the guarded `Back to <workspace>` link with and without unconfirmed changes, and confirm the existing warning and cancel behavior. No editor redesign is requested.

Earlier browsing shell/index and workspace detail owner checks remain open unless confirmed in this pass.

## Git handoff

Initial state: branch `main` at `bcd05dd`, aligned with `origin/main` (0 ahead, 0 behind); push remote `git@github.com-personal:riffsmith/Parley.git`. No agent staged, committed or pushed. The uncommitted worktree now contains three related slices: the preceding browsing shell/index, the workspace detail/index touch-up, and this cross-route hardening pass.

- **This session's new path:** `apps/web/src/components/dialogFocus.ts`.
- **Mixed files (earlier slices plus this session):** `apps/web/src/components/WorkspaceRegister.tsx`, `apps/web/src/pages/WorkspacesPage.tsx`, `apps/web/src/pages/WorkspaceDetailPage.tsx`, `apps/web/src/components/MembersSection.tsx`, `apps/web/src/components/DiagramsSection.tsx`, `apps/web/src/components/CreateWorkspaceDialog.tsx`, `apps/web/src/components/CreateDiagramDialog.tsx`, `apps/web/src/components/AddMemberDialog.tsx`, `apps/web/src/components/ConfirmDialog.tsx`, `apps/web/src/components/EditorWorkspaceNavigation.tsx`, `apps/web/src/pages/DiagramEditorPage.tsx`, `apps/web/src/pages/workspaceDetail.test.ts`, `apps/web/src/pages/workspacesIndex.test.ts`, `apps/web/src/components/navigation.test.ts`, `docs/architecture/frontend-architecture.md`, `docs/design/interaction-specifications.md`, `docs/handover/development-handover.md`, `docs/handover/known-issues.md`, `docs/handover/latest-session-report.md`, `docs/handover/project-status.md`, `docs/implementation/task-breakdown.md`.
- **Pre-existing browsing shell/index-only paths:** `apps/web/src/components/AppShell.tsx`, `apps/web/src/components/EditorDisclosure.tsx`, `apps/web/src/components/browsingShell.test.ts`, `apps/web/src/router.tsx`, `apps/web/src/router.test.ts`.
- **Exclude unless the owner opts in:** untracked `frontend-research.md`. Never stage `.env`, credentials, generated `dist/` output or screenshots.

The combined staging command covers all three uncommitted slices. Separate commits would require owner hunk selection in the mixed files.

```bash
git status --short --branch
git diff --check
git diff
git ls-files --others --exclude-standard
git remote get-url --push origin
git rev-list --left-right --count HEAD...origin/main

git add -- \
  apps/web/src/components/AddMemberDialog.tsx \
  apps/web/src/components/AppShell.tsx \
  apps/web/src/components/ConfirmDialog.tsx \
  apps/web/src/components/CreateDiagramDialog.tsx \
  apps/web/src/components/CreateWorkspaceDialog.tsx \
  apps/web/src/components/DiagramsSection.tsx \
  apps/web/src/components/EditorDisclosure.tsx \
  apps/web/src/components/EditorWorkspaceNavigation.tsx \
  apps/web/src/components/MembersSection.tsx \
  apps/web/src/components/WorkspaceRegister.tsx \
  apps/web/src/components/browsingShell.test.ts \
  apps/web/src/components/dialogFocus.ts \
  apps/web/src/components/navigation.test.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/pages/WorkspaceDetailPage.tsx \
  apps/web/src/pages/WorkspacesPage.tsx \
  apps/web/src/pages/workspaceDetail.test.ts \
  apps/web/src/pages/workspacesIndex.test.ts \
  apps/web/src/router.test.ts \
  apps/web/src/router.tsx \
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
git commit -m "Refine workspace browsing and detail accessibility"
git push origin main
```
