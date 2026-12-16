# S7B live presence and Day 2 owner report

Day 2 is accepted. S5, S6 and S7 are accepted, including S5B, S6A, S6B, S7A and S7B. Day 1 and S5A remain accepted. S8 remains unstarted.

## Agent implementation and evidence

- The server slice owns `packages/shared/src/index.ts`, the API realtime protocol and room lifecycle, and the operation service's internal committed-document return. An authorized join receives a graph snapshot and current presence roster. Independent connection IDs let multiple tabs share an account roster entry and keep their own markers. The server validates shape, scope, coordinates, selection IDs and session/access. It coalesces queued consecutive updates and removes silent sockets after approximately 30 seconds. A committed deletion clears obsolete node and edge highlights. Presence never writes the graph or operation receipts.
- The client slice owns the web realtime client, editor controller, editor page and presence presentation. Remote state and outgoing samples are separate from the confirmed graph, operation queue and recovery record. Cursor samples coalesce at 100 ms and clear on pointer exit, blur or five seconds idle. The cursor and label use the viewer's viewport, and presence clears through the existing disconnect/resync lifecycle. Very large selections are shortened if needed to fit the 64 KiB socket frame budget.
- Independent non-browser QA reviewed the server/client presence paths. Follow-up changes bounded queued samples during database reads, pruned selected elements on commit, adjusted the existing operation-test helpers for roster traffic, and let other tabs of the same account show markers. Browser rendering, alignment and interaction require the owner checks below.
- Agent verification used Node 26.13.1, pnpm 12.29.0 and a separate disposable PostgreSQL 18.7 cluster. Independently signed-in programmatic clients exercised Fastify and real WebSockets. The combined targeted suite passed all 84 tests in 7 files. The full suite passed all 261 tests in 25 files. Typecheck, lint, formatting, build and Git whitespace checks passed. Vite warned that the minified client bundle exceeded 500 kB. No browser was operated, automated or screenshotted.

## Owner progress

The owner passed checks 1–15. The receipt migration is applied in development and the existing disposable Compose database is `parley_test`. The owner verified 21 transport tests, 63 client/editor/recovery tests and the 261-test regression suite before the two inspector fixes. After each inspector fix, the agent passed the 41 focused Properties and live-editor tests and static checks. The owner confirmed typing and deliberate Enter submission after the fixes, including submission of an unchanged recovered draft.

Both editors detected the version gap at version 49 and returned live at version 51 after explicit Resync. Session invalidation returned HTTP 204, redirected B to sign-in and removed B from A's roster. B connected again after a clean reload removed the temporary DevTools shim. The owner reported passing cursor alignment, identity and selection, tab departures and reconnect cleanup, and diagram and outsider isolation. The final screenshot shows reciprocal remote node highlights across distinct pan and zoom settings. Cursor and isolation behavior are owner-reported. The acknowledgement timing races are covered by automated tests.

## Reproduction checklist

### Setup and terminal checks

1. **Local setup.** From the repository root, run `node --version`, `pnpm --version` and `pnpm install`. Use Node 24 or newer and pnpm 12.20.0 or newer within major version 12. Keep the existing ignored `.env`. If absent, copy `.env.example` and configure it locally. Set `APP_ORIGIN=http://127.0.0.1:5173` for the default Vite URL. Run `pnpm db:up` and `pnpm db:migrate` against development. Verify the S5A receipt migration `0002_diagram_operation_receipts.sql` with `docker compose exec postgres psql -U parley -d parley -c "SELECT to_regclass('public.diagram_operation_receipts') IS NOT NULL AS receipts_ready;"` with the default Compose database. Expect `t`. If setup fails, record the command, versions and sanitized error.
2. **Disposable test database.** Prerequisite is PostgreSQL with the test database separate from development. The owner's Compose setup already has `parley_test`. On a fresh setup, create it once with `docker compose exec postgres psql -U parley -d postgres -c 'CREATE DATABASE parley_test;'`. Configure `TEST_DATABASE_URL` privately in `.env` or the invoking shell. Before running a database suite, run this check from the root. It checks the effective database names and performs a read-only identity query without printing connection strings. Confirm privately that the test host, port and database are yours to clear. The suites truncate project tables in that database.

   ```sh
   pnpm --filter @parley/api exec node --env-file-if-exists=../../.env --input-type=module - <<'JS'
   import pg from "pg";
   const expected = "parley_test";
   let client;
   try {
     const dev = new URL(process.env.DATABASE_URL);
     const test = new URL(process.env.TEST_DATABASE_URL);
     if (!/^postgres(?:ql)?:$/.test(test.protocol) ||
         decodeURIComponent(test.pathname) !== "/" + expected ||
         decodeURIComponent(dev.pathname) === "/" + expected) {
       throw new Error("Unexpected database target");
     }
     client = new pg.Client({
       connectionString: process.env.TEST_DATABASE_URL,
       connectionTimeoutMillis: 3000,
     });
     await client.connect();
     const { rows } = await client.query("SELECT current_database() AS name");
     if (rows[0].name !== expected) throw new Error("Unexpected database identity");
     console.log("Connected to the expected test database. Confirm the server is disposable.");
   } catch {
     console.error("Check database identity, connectivity and local configuration privately.");
     process.exitCode = 1;
   } finally {
     await client?.end();
   }
   JS
   ```

   For a different disposable test database, substitute its verified name in `expected`, which must contain `test`. If verification fails, record only the failure message and whether the databases are on the same server.

3. **Targeted terminal gates.** Prerequisite is step 2. The first command covers the S5B terminal gate and also covers S7B server presence. Expect 21 tests. The second covers S6A wire/model and real-client convergence, S6B live intents/editor and persistence, S7A bounded recovery and S7B client presence. Expect 63 tests. S6A has no standalone browser check. If either fails, record the failing test name and its sanitized assertion or stack.

   ```sh
   pnpm test apps/api/test/realtime.integration.test.ts apps/api/test/realtime.unit.test.ts
   pnpm test apps/web/src/realtime/client.test.ts apps/api/test/realtime-client.integration.test.ts \
     apps/web/src/realtime/reconnect.test.ts apps/web/src/diagrams/liveEditor.test.ts \
     apps/api/test/live-editor.integration.test.ts
   ```

4. **Full verification.** With the same disposable database, run the complete checks once. Expect 25 files and 261 passed tests, successful workspace typecheck and build, no lint errors, all files formatted, and no `git diff --check` output. The full suite is the regression gate. The targeted commands above locate failures by feature and do not repeat the same targeted files. Record any failing command and sanitized output.

   ```sh
   pnpm typecheck
   pnpm lint
   pnpm format:check
   pnpm test
   pnpm build
   git diff --check
   ```

5. **Start development.** With the development migrations applied, run `pnpm dev:api` in one terminal and `pnpm dev:web` in another. Open `http://127.0.0.1:5173/workspaces` in browser profile A. Expect the sign-in screen if logged out, then the workspace dashboard. Use the same host and port in each profile. If startup fails, record which process exited, the configured ports and the sanitized error.

### Manual browser fixture and S6B editing

6. **Shared disposable fixture.** Reuse a shared workspace with an owner and a registered member. If needed, register accounts with distinct display names at `/register` in two independent browser profiles. As owner A, create a workspace, choose **Add member** and enter member B's registered email. In that workspace choose **New diagram**, name it `Day 2 collaboration check` and copy its URL to profile B. The route is `http://127.0.0.1:5173/workspaces/<workspaceId>/diagrams/<diagramId>`. Add Router and Switch and name them `Core router` and `Access switch`. Drag from a Router handle to a Switch handle to connect them. Expect matching graphs and versions after edits settle. If setup fails, record the profile, route, action and visible status.
7. **Live edits and persistence.** Passed on the owner retest. Reload both profiles, type at least four characters into a node Label and verify the page stays visible and the version stays fixed until Enter or blur. Then, with both profiles live on the same diagram, select the router in A and rename it `Core router A` in Properties. Press Enter or move focus to commit. In B, drag the switch to a distinct position and release. Watch each peer receive the other's edit without reload. Reload both pages and verify the two changes and matching versions. Record the action, version and profile that first diverged if it fails.
8. **Selection and connected deletion.** Passed on the owner retest. Record the current version in both profiles. Click a node, then the edge, then the canvas background. Expect the graph, labels, positions and version to stay the same. In A select the switch and use **Delete selected**. Expect the switch and incident edge to disappear in both profiles with a single version increment. Reload to confirm. Re-add the switch and edge for recovery and presence checks. If it fails, record both versions and which element stayed or changed.

### Manual S7A recovery

9. **Interrupt only B's diagram socket.** With the fixture live, in B's DevTools Sources open `apps/web/src/realtime/client.ts` (search for `createBrowserTransportFactory`). Remove any earlier breakpoint on `socket.onopen`. Set the breakpoint on `const socket = new WebSocket(options.url ?? browserRealtimeUrl());` and reload B. While paused before that line runs, evaluate the snippet below in the paused page Console, remove the breakpoint and resume. Pausing after construction can let the socket open before the app attaches its handler, leaving the editor on **Connecting…**. The shim affects only this page's future `/ws` construction when enabled. Once both profiles are live, in B run `window.parleyBlockWS = true; window.parleySocket.close(4000, "Owner recovery check");`. Confirm B says **Reconnecting…** and can pan, zoom and select while Add, drag, connect, delete and property writes are disabled. A stays live. Record the socket close code and both editor statuses on failure.

   ```js
   window.parleyBlockWS = false;
   window.parleyNativeWS = window.WebSocket;
   window.WebSocket = new Proxy(window.parleyNativeWS, {
     construct(Native, args) {
       const diagramSocket = new URL(String(args[0])).pathname === "/ws";
       if (diagramSocket && window.parleyBlockWS) {
         throw new Error("Owner recovery check");
       }
       const opened = new Native(...args);
       if (diagramSocket) window.parleySocket = opened;
       return opened;
     },
   });
   ```

10. **Catch up and check local input.** While B is interrupted, rename the router in A to `Recovered from A`. In B set `window.parleyBlockWS = false`. Allow the next retry or click **Retry** if B already shows **Offline — editing paused**. Expect B to show the new label/version from the fresh snapshot. For dirty inspector text, with B live and the shim installed, schedule `setTimeout(() => { window.parleyBlockWS = true; window.parleySocket.close(4000, "Owner dirty input check"); }, 5000)` in B. Immediately focus the router label in B, type `B draft only` and keep focus there without pressing Enter until disconnection. Expect A's confirmed label/version to stay unchanged. Unblock B after it is read-only and reconnect. Where the Properties field remains selected, expect the safe draft and the unconfirmed-work notice. Verify the draft stays local until a deliberate commit. Focus the recovered text and press Enter without editing it first. Expect the label to update in both profiles and the version to advance once. Record the focus, draft text and versions on failure. The send/ack/broadcast race is timing-dependent manually. The exact automated cases are “keeps an unknown sent edit out of the recovered graph and never replays it”, “settles an acknowledged operation whose broadcast was missed from the fresh snapshot”, “records never-sent queued work instead of dropping it silently” and “records dirty inspector text separately on a fresh snapshot” in `apps/web/src/diagrams/liveEditor.test.ts`. The real PostgreSQL catch-up case is “a disconnected editor reconnects after another editor commits and catches up without undoing the change” in `apps/api/test/live-editor.integration.test.ts`.
11. **Explicit version-gap Resync.** Prerequisite is both profiles live with no pending edits and the disposable fixture open. In A's Console run the following to perform one intentional HTTP Save of the same graph at its current version. Expect HTTP 200. Then move the switch in A through the editor. The resulting socket broadcast skips a version in both editors. Expect **Out of sync — resync needed**, retained read-only graph and no automatic retry. Click **Resync** in both profiles. Expect matching fresh versions and the switch at the committed position. Record the PUT status, shown versions, and whether Resync offered the current graph on failure. After this check reload B to remove the temporary shim. A reload clears both the shim and its saved constructor. Avoid restoring from an absent saved constructor.

```js
const endpoint = "/api" + location.pathname;
const current = await fetch(endpoint);
if (!current.ok) throw new Error("Read failed: " + current.status);
const { diagram } = await current.json();
const write = await fetch(endpoint, {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ document: diagram.document }),
});
console.log("Version-gap setup status", write.status);
```

12. **Terminal session.** With both profiles live on the disposable fixture, invalidate B's current session from B's editor Console with `(await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status`. Expect 204. Return focus to B and move its pointer in the canvas, or wait for the next heartbeat (about 15 seconds). Expect B to return to sign-in, stop retrying and clear protected draft/presence. A remains live and B disappears from A's roster. Sign B back in before presence checks. If B shows Offline after sign-in, run `typeof window.WebSocket` in B. An `undefined` result after restoring the shim means the Console assignment cleared the constructor. Reload B and confirm Live. If a clean reload still fails, record the first new Console error and whether the Network tab shows a `/ws` upgrade. Membership revocation uses the programmatic database fixture in “prunes removed nodes and incident edges and denies presence after access revocation” in `apps/api/test/realtime.integration.test.ts`. Record the HTTP status, elapsed time and visible state if the terminal check fails.

### Manual S7B presence

13. **Identity, coordinates and selection.** With both live, confirm A and B are each listed once by display name and the local account says **(you)**. In B change zoom and pan so the router is visible in a different place and at a different scale. In A move the cursor across the center of the router. In B the labeled cursor should follow the same points relative to the device. Select the router in A, then the edge, then click empty canvas. B sees the appropriate node outline and edge highlight clear in order and can still pan, zoom, use controls, select and press F2 in the meantime. Check cursor exit and five seconds of idle hide the cursor, and presence alone keeps both versions fixed. On failure record which marker, direction, zoom/pan state and version.
14. **Departures, tabs and reconnect.** Open the same diagram in a second B tab. Expect one B roster entry in A and independent tab markers. Close one B tab. Its markers clear while B stays in the roster. Close or navigate away from the last B tab. A removes B. Reopen and expect the roster to return with fresh empty markers until pointer/selection input. Repeat step 9 in the only remaining B tab with a visible B selection, observe removal in A and B's local presence clearing, then unblock and reconnect. Expect B's old cursor/selection to stay cleared until new input. For a silent connection, the automated “removes a silent socket that stops answering WebSocket pings” case checks the roughly 30-second server bound. If manual cleanup fails, record the tab count, disconnect method, elapsed time and stale marker.
15. **Isolation.** Create a second disposable diagram in the same workspace. Open it in B while A remains on the first. A must lose B's entry and neither screen should receive the other's markers. In a third independent profile, register an outsider without adding workspace membership. Open the first diagram URL there. Expect **Diagram unavailable** without graph, roster or cursor markers. If access fails, record the profile role, route and actual status. Report results with the template below. Attach one side-by-side capture for cursor alignment with different viewport settings. For failures, attach a screenshot only when a visible state is needed to judge the failure. Exclude credentials, cookies and request headers.

```text
Environment (browser, Node/pnpm):
Checks 1–15 (each Pass / Fail / Pending):
Failing check, profile, exact action, expected vs actual:
Versions/statuses and elapsed time if relevant:
Alignment screenshot or failure-only screenshots:
```

## Combined Git handoff through S7B

The starting branch was `main` at `2d118fa`, tracking `origin/main` at `git@github.com-personal:riffsmith/Parley.git`. It started with 28 modified tracked paths and 22 untracked project paths from the combined work, and finishes with 28 modified tracked paths and 23 untracked project paths. There are no tracked deletions, staged paths, or local commits ahead of the configured upstream. The only new untracked path since the start is `apps/web/src/diagrams/DiagramPresence.tsx`. Files touched in earlier slices remain combined where they overlap. The tree and the previous combined handoff show no unrelated owner changes or uncertain paths. Keep the ignored `AGENTS.md`, `.env`, dependencies, generated builds and caches local.

**Owner only.** Inspect first. Expect the intended paths below and an empty staged listing. If staging has changed since this handoff, inspect `git diff --cached -- PATH`. To exclude an entire path while preserving the working copy, use `git restore --staged -- PATH`. For any path newly mixed with unrelated owner work, omit it from the block and use `git add -p -- PATH` on just the intended hunks.

```sh
git status --short --branch -uall
git diff --name-status
git ls-files --others --exclude-standard
git diff --cached --name-status
git branch -vv
git remote -v
git log --oneline '@{upstream}..HEAD'
git diff --check
git diff
```

Stage the combined feature with explicit paths.

```sh
git add -- \
  apps/api/db/migrations/0002_diagram_operation_receipts.sql \
  apps/api/db/migrations/meta/0002_snapshot.json \
  apps/api/db/migrations/meta/_journal.json \
  apps/api/package.json \
  apps/api/src/access/resource-access.ts \
  apps/api/src/app.ts \
  apps/api/src/db/schema.ts \
  apps/api/src/diagrams/errors.ts \
  apps/api/src/diagrams/operations.ts \
  apps/api/src/diagrams/service.ts \
  apps/api/src/diagrams/validation.ts \
  apps/api/src/realtime/protocol.ts \
  apps/api/src/realtime/rooms.ts \
  apps/api/src/realtime/routes.ts \
  apps/api/test/diagrams-save.integration.test.ts \
  apps/api/test/live-editor.integration.test.ts \
  apps/api/test/realtime-client.integration.test.ts \
  apps/api/test/realtime.integration.test.ts \
  apps/api/test/realtime.unit.test.ts \
  apps/api/tsconfig.json \
  apps/web/src/diagrams/DiagramPresence.tsx \
  apps/web/src/diagrams/DiagramProperties.tsx \
  apps/web/src/diagrams/intents.ts \
  apps/web/src/diagrams/liveEditor.test.ts \
  apps/web/src/diagrams/liveEditor.ts \
  apps/web/src/diagrams/livePresentation.ts \
  apps/web/src/diagrams/propertyEditor.ts \
  apps/web/src/diagrams/stencils.ts \
  apps/web/src/pages/DiagramEditorPage.tsx \
  apps/web/src/realtime/client.test.ts \
  apps/web/src/realtime/client.ts \
  apps/web/src/realtime/index.ts \
  apps/web/src/realtime/messages.ts \
  apps/web/src/realtime/model.ts \
  apps/web/src/realtime/reconnect.test.ts \
  apps/web/src/realtime/reconnect.ts \
  docs/architecture/api-contracts.md \
  docs/architecture/backend-architecture.md \
  docs/architecture/diagram-document.md \
  docs/architecture/frontend-architecture.md \
  docs/architecture/realtime-protocol.md \
  docs/decisions/diagram-persistence.md \
  docs/decisions/realtime-synchronization.md \
  docs/design/interaction-specifications.md \
  docs/handover/development-handover.md \
  docs/handover/known-issues.md \
  docs/handover/latest-session-report.md \
  docs/handover/project-status.md \
  docs/implementation/task-breakdown.md \
  packages/shared/src/index.ts \
  pnpm-lock.yaml
```

Review the staged diff and whitespace before committing. Then publish the combined commit to the configured remote.

```sh
git status --short --branch -uall
git diff --cached --name-status
git diff --cached --check
git diff --cached
git commit -m "Add live diagram collaboration and recovery"
git push origin main
```
