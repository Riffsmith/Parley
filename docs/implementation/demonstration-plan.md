# Local school demo runbook

Status: S12 delivered the local packaging, sample recipes, spoken demo, fallback fixture and verification checklist. S12, S11 and Day 4 remain `IMPLEMENTED_AWAITING_USER_VERIFICATION` until the owner completes the combined S11/S12 checks. This runbook uses the local PostgreSQL + single Fastify API + Vite frontend path only; no hosting, seeder, importer or template system was added. There is no committed sample mechanism, so the samples and the finished Asynchronous order processing demo use short owner-driven creation recipes with the existing palette. The Queue and Worker stencils were added in the later async processing slice. No browser was operated, automated or screenshotted by any agent.

See [user workflows](../product/user-workflows.md), [task progress](task-breakdown.md) and the [latest report](../handover/latest-session-report.md) for verification evidence and the single owner checklist.

## 1. Start from a fresh checkout

Prerequisites (verified on the agent host): Node 26.13.1 (Node 24 or newer required), pnpm 12.29.0 (12.20.0 or newer within major version 12), Docker 29.10.2 with Compose 5.8.1, and free local ports 5432, 3001 and 5173. No cloud account, real credential or secret is required.

1. Run `pnpm install` in the repository root.
2. Preserve any existing root `.env`. If it does not exist, copy the template: `cp .env.example .env`. The template uses local-only placeholders (`parley-local-only` is not a real password). Keep `.env` out of Git.
3. Start PostgreSQL and wait for the health check: `pnpm db:up`, then `docker compose ps` shows `parley-postgres-1` as healthy.
4. Create the separate disposable test database once on a fresh checkout (skip if it already exists):
   ```sh
   docker compose exec postgres psql -U parley -d postgres -c 'CREATE DATABASE parley_test;'
   ```
   Confirm root `.env` contains `TEST_DATABASE_URL=postgresql://parley:parley-local-only@127.0.0.1:5432/parley_test`. Never set it equal to `DATABASE_URL`.
5. Apply committed migrations to the demo/development database explicitly: `pnpm db:migrate`. Startup never migrates, seeds or resets data.
6. Start the two apps in separate foreground terminals (combined `pnpm dev` suspended Vite on the owner host):
   ```sh
   pnpm dev:api
   pnpm dev:web
   ```
7. Open http://127.0.0.1:5173 as the owner.

Ready signs: the API terminal prints `Parley API listening at http://127.0.0.1:3001`; Vite prints `Local: http://127.0.0.1:5173/`; both `curl -fsS http://127.0.0.1:3001/api/health` and `curl -fsS http://127.0.0.1:5173/api/health` return `{"status":"ok"}`; the login page loads.

### Demo database versus disposable test database

| Database      | Setting             | Owner of data                                       | Test behavior                                                                                                                                        |
| ------------- | ------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parley`      | `DATABASE_URL`      | Demo/development data in Compose volume `parley-db` | Never migrated or cleared by tests; keep for the school demo                                                                                         |
| `parley_test` | `TEST_DATABASE_URL` | Disposable, dedicated to integration tests          | Harness applies committed migrations and truncates tables between tests; refuses a missing URL, the development URL, or a name without a test marker |

Do not run `pnpm test` against `parley`. Do not run `docker compose down -v`; that clears the demo volume.

### Full terminal regression run

```sh
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && git diff --check
```

`pnpm test` needs the disposable `parley_test` database above. The build emits a pre-existing React Flow chunk-size notice over 500 kB; that notice is not a failure.

## 2. Prepare the demo diagrams (existing palette only)

No seeder or template exists and none is required. Create each diagram once in the owner profile in a shared workspace, then keep it for rehearsal and the demo. Existing palette buttons, in order: Router, Switch, Firewall, Client, Load balancer, Server, API service, Database, Queue, Worker, Rectangle, Ellipse, Diamond, Parallelogram, Text, and Component (under the collapsed UML group). To build a diagram: click a palette button to place the node, drag nodes apart, select a node and edit its Label in Properties (press Enter or blur to commit; F2 focuses Properties), drag from a node's connection handle to another node to create a connection, and select a connection to edit its label, set Start/End arrowheads, or press Delete to remove it. The live editor reports Saved only after the server confirms each edit; wait for Saved before saving a revision.

### Sample 1 — Checkout Timeout Review (network troubleshooting)

1. Create a diagram named `Checkout Timeout Review`.
2. Place three **Server** nodes and arrange them left to right, with the load balancer on the left and the two checkout instances stacked on the right:
   - `Load balancer` — type `Load balancer` where that stencil is available; an existing fixture using `Server` with its label renamed to `Load balancer` stays valid and does not need editing
   - `Old checkout` — type `Server`
   - `Healthy checkout` — type `Server`
3. Connect `Load balancer` → `Old checkout` (one connection; left unlabeled for clarity). Leave `Healthy checkout` unconnected. Wait for Saved.
4. Open Comments with the `Load balancer` node selected (not an edge) and start the discussion anchored to `Load balancer`. This anchor stays on the load balancer for the whole review.
5. The planned change is to remove the old connection and connect the healthy instance: select the `Load balancer` → `Old checkout` connection and press Delete, then drag from `Load balancer` to `Healthy checkout` to add the new connection. Wait for Saved before review actions.

### Sample 2 — How Parley works (architecture overview)

1. Create a diagram named `How Parley works`.
2. Place four nodes left to right:
   - `Browser / user profiles` — type `Client` where that stencil is available (an existing fixture using `Rectangle` with this label stays valid and does not need editing)
   - `React + React Flow editor` — type `Rectangle`
   - `Fastify API` — type `API service`
   - `PostgreSQL` — type `Database`
3. Connect them in order with three connections:
   - `Browser / user profiles` → `React + React Flow editor` (optional label `browser`)
   - `React + React Flow editor` → `Fastify API` — label `HTTP / WebSocket`
   - `Fastify API` → `PostgreSQL` — label `SQL`
4. Below the row (not connected), place one **Text** node: `Presence is temporary. Graph changes and review records persist.`
5. Wait for Saved, zoom to fit if needed, and confirm all labels are readable at demo size. This is an informal overview with existing shapes, not a formal C4 diagram.

### Sample 3 — Checkout components (UML visual notation only)

1. Create a diagram named `Checkout components`.
2. Open the collapsed **UML** palette group and place two **Component** nodes, then place one **Database** from Services & data:
   - `Checkout UI` — type `Component`, renamed in Properties
   - `Checkout service` — type `Component`, renamed in Properties
   - `PostgreSQL` — type `Database`
3. Connect them in order with existing connections and label them:
   - `Checkout UI` → `Checkout service` — label `HTTPS`
   - `Checkout service` → `PostgreSQL` — label `SQL`
4. Wait for Saved and confirm both nodes keep the Component badge after renaming.

This sample demonstrates visual notation only. The Component stencil is a persisted visual identity, not a UML model: the labeled connections are ordinary diagram edges, and the `HTTPS` and `SQL` labels carry no enforced interface, dependency or any other UML semantic relationship. Nothing validates or interprets the notation.

### Finished demo — Asynchronous order processing

**Fixture status:** this diagram does **not** exist in the repository or in any pre-seeded workspace. There is no seeder, importer, template or copy feature, and agents did not create, migrate or modify development data. The owner must assemble this one diagram once in Firefox with the recipe below. Queue and Worker are new persisted node types: reload both signed-in browser profiles onto the same current build before either profile inserts a Queue or Worker node, because older open tabs reject unknown node types.

1. Create one diagram named `Asynchronous order processing`.
2. In Services & data, place these five nodes left to right on the same row, with about 60 px between boxes (for example at these diagram positions, where the default box is 160 × 56):
   - `Storefront` — type `Client`, at about `x=0, y=0`
   - `Orders API` — type `API service`, at about `x=220, y=0`
   - `Order jobs` — type `Queue`, at about `x=440, y=0`
   - `Order processor` — type `Worker`, at about `x=660, y=0`
   - `Orders DB` — type `Database`, at about `x=880, y=0`
     Rename each placed node in Properties to the quoted label. The stored type and glyph stay Client, API service, Queue, Worker and Database.
3. Place one **Text** node below the row, not connected to anything, at about `x=220, y=120`. Set its Text to exactly: `The API accepts the order. The worker processes it separately.` Drag its bottom-right corner wider (about 480 px) so the sentence stays readable. This picture describes the architecture; it does not simulate queue execution or worker processing.
4. Connect the row left to right with four existing default Right → Left connections (drag from each node's right handle to the next node's left handle), then set each connection's label in Properties:
   - `Storefront` → `Orders API` — label `Submit order`
   - `Orders API` → `Order jobs` — label `Enqueue job`
   - `Order jobs` → `Order processor` — label `Deliver job`
   - `Order processor` → `Orders DB` — label `Write order record`
     No bend points are needed; keep the automatic curves. The point of the example is that the API accepts the order and the worker processes it separately.
5. Select each of the four connections and set **Properties → End** to `Arrow` and leave **Start** at `None`. Confirm all four arrowheads point left to right into the target nodes, all labels are readable, no edges cross, and the diagram reports Saved. Zoom to fit if needed.
6. **Presentation beat (comments):** select the `Order jobs` node (not a connection), open **Inspector → Comments → This element** and start one discussion with the question `What happens if the worker falls behind?`. Move `Order jobs` slightly and reload the page: the question stays attached to that node by its stable element ID, not to a screen position. In the second signed-in profile, select `Order jobs` and press **Refresh comments** (comments are HTTP-only) to show the same question attached to the diagram. Mention that the stored type remains Queue after renaming and that sandbox/live status is not simulated.

## 3. Spoken demo (short)

Use two separate browser profiles signed in as the workspace owner and a member. Comments and decisions are HTTP-only: the other profile sees them only after pressing **Refresh comments** or **Refresh decisions**, and saved revisions appear in the Decisions link selector after its Refresh. Do not claim instant cross-profile comment or decision delivery.

Suggested script (about two minutes):

1. "Parley is a shared technical review workspace. It runs entirely locally with React, React Flow, Fastify and PostgreSQL."
2. Open **How Parley works**: "The browser profiles connect to the React + React Flow editor over HTTP/WebSocket. The editor calls the Fastify API, which stores durable data in PostgreSQL. Presence is temporary, but graph changes, comments, revisions and decisions persist."
3. Open **Checkout Timeout Review** in both profiles: point out the online participants and cursors on the live canvas. "Before the change, the load balancer routes to Old checkout. The discussion is anchored to the load balancer, not the edge."
4. In the member profile, delete the old connection and connect `Healthy checkout`. "The owner sees the member's accepted edits live, and the diagram reports Saved after the server commits them."
5. In the owner profile, wait for Saved, save the revision `After`; in History compare `Before` → `After` and show Added 1 / Removed 1 / Changed 0. "The comparison reports one removed connection and one added connection by stable element ID."
6. In Comments, resolve the load balancer thread; in Decisions, record a decision linked to `After`; in the member profile, Refresh Decisions and open the linked snapshot with **Open snapshot**, then close it with Escape. "The saved snapshot is read-only; opening and closing it does not change the live graph or version."
7. Reload the page. "The new route, resolved discussion, both revisions and the linked decision survive reload."

## 4. Fallback if the live two-profile demo is unreliable

Prepare one owner-driven completed fixture beforehand (no clone or restore feature exists): create a third diagram named `Checkout Timeout Review — completed backup` and run Sample 1 plus the full review once, leaving it with the resolved thread on `Load balancer`, saved revisions `Before` and `After`, a recorded decision linked to `After`, and the new `Load balancer` → `Healthy checkout` connection.

If live two-profile collaboration stalls during the demo (for example the second profile disconnects or is unavailable), switch to this prepared diagram in the owner profile only and show the saved outcome directly:

1. Open Comments → All threads and open the resolved load balancer thread (Resolved badge, reply visible).
2. Open History, compare `Before` → `After`, and show Added 1 / Removed 1 / Changed 0.
3. Open Decisions and use **Open snapshot** on the note linked to `After`; show the read-only overlay and close it with Escape.
4. Reload the page and show the graph, thread, revisions and decision persist.

Say clearly that this is a prepared completed review, not a live two-person session. Do not assume clone, restore, instant comment sync or live decision delivery.

## 5. Agent verification recorded in S12 (not owner checks)

- Fresh disposable database `parley_s12_smoke_test` created from an empty state, `pnpm db:migrate` applied all six migrations, and the ten application/migration tables plus Drizzle metadata were present; the database was dropped afterwards. The owner's `parley` demo database was never touched and `parley_test` was used only by `pnpm test`.
- On alternate ports (3101 API, 5183 Vite) with the disposable database, the documented dev commands started successfully: API printed `Parley API listening at http://127.0.0.1:3101`, direct health and proxied health both returned `{"status":"ok"}`, and Vite served the page title `Parley`. The owner's running ports 3001/5173 were not disturbed.
- Full checks at the final checkout are recorded in the [latest session report](../handover/latest-session-report.md): typecheck, lint, format check, full test suite on isolated `parley_test` (including real-PostgreSQL, WebSocket realtime and review integration suites), build and `git diff --check`.
- Could not check: browser interaction, visual wrapping/spacing, screenshot evidence and the owner's two-profile rehearsal (owner-only browser policy).
