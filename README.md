# Parley

Parley is a local, real-time workspace for network troubleshooting and architecture review. Teams sign in, open a shared workspace and edit one technical diagram together in the browser. They can see each other's presence, discuss a node or connection in place, save named snapshots, compare two snapshots and record a decision that links to a snapshot.

Parley runs on your machine with React, React Flow, Fastify, PostgreSQL and WebSockets. It describes architecture and supports review. It does not execute infrastructure changes or connect to cloud services.

## What you can do

- **Share workspaces.** A workspace owner adds existing registered users by email. Owners and members can open and edit the workspace diagrams. A copied link never grants access to an outsider.
- **Draw technical diagrams.** Add routers, switches, firewalls, clients, load balancers, servers, API services, databases, queues, workers and UML components. Add rectangles, ellipses, diamonds, parallelograms and text notes. Edit labels, resize nodes from the corners, set preset or custom HEX border colors, fill shapes and round shape corners. Connect any left or right handle pair, add line colors and labels, choose start and end arrowheads, and add optional manual bend points.
- **Edit together live.** Two signed-in users in the same diagram see each other's cursors and selections. Graph edits sync over authenticated WebSockets and count as Saved only after PostgreSQL commits them. The editor shows reconnecting, conflict and recovery states.
- **Review in context.** Pin comment threads to nodes or connections. Threads stay attached by element ID when a node moves or is renamed, and stay readable if the element is deleted. Save immutable named revisions, open a read-only preview and compare two revisions by element ID. Record decision notes and optionally link a revision of the same diagram. Comments, revisions and decisions are read over HTTP, so other profiles use Refresh to see them.
- **Keep everything local.** Users, session data, workspaces, diagrams, comments, revisions and decisions persist in local PostgreSQL. No cloud account is needed.

## Local setup

Full prerequisites and the demo runbook are in the [demo runbook](docs/implementation/demonstration-plan.md).

1. Install Node 24 or newer (verified with Node 26.13.1), pnpm 12.20.0 or newer in major version 12 (verified with pnpm 12.29.0), and Docker with Compose (verified with Docker 29.10.2 and Compose 5.8.1). Ports `127.0.0.1:5432`, `3001` and `5173` must be free.
2. From the repository root, install dependencies:

   ```sh
   pnpm install
   ```

3. Create the root `.env` if it does not exist. Keep any existing `.env` values. The template uses local-only placeholders, not real credentials:

   ```sh
   cp .env.example .env
   ```

4. Start PostgreSQL and wait for the container to report healthy:

   ```sh
   pnpm db:up
   docker compose ps
   ```

5. Create the separate disposable test database once (skip this step if it already exists):

   ```sh
   docker compose exec postgres psql -U parley -d postgres -c 'CREATE DATABASE parley_test;'
   ```

   Keep `TEST_DATABASE_URL` in `.env` pointed at `parley_test`. Never set it to the development database URL.

6. Apply committed migrations to the development database. Startup never migrates or resets data:

   ```sh
   pnpm db:migrate
   ```

7. Start the API and web app in two separate terminals:

   ```sh
   pnpm dev:api
   pnpm dev:web
   ```

   Use two terminals. Combined `pnpm dev` suspended Vite on the owner host.

8. Open http://127.0.0.1:5173. Register an account, create a workspace and create a diagram. Sign in as a second account in another browser profile, add it to the workspace by email from the first account, and open the same diagram in both profiles.

Ready signs: the API terminal prints `Parley API listening at http://127.0.0.1:3001`; the Vite terminal prints `Local: http://127.0.0.1:5173/`; `curl -fsS http://127.0.0.1:3001/api/health` and `curl -fsS http://127.0.0.1:5173/api/health` both return `{"status":"ok"}`; and the login page loads at http://127.0.0.1:5173.

After a new build that adds node types or UI, reload both signed-in profiles before adding those elements. Older open tabs reject unknown node types until they reload.

### Development and test databases

| Database      | Setting             | Purpose and behavior                                                                                                                      |
| ------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `parley`      | `DATABASE_URL`      | Demo and development data in the persistent `parley-db` Compose volume. Tests never truncate it. Do not run `docker compose down -v`.     |
| `parley_test` | `TEST_DATABASE_URL` | Disposable database for integration tests. The test harness applies migrations and truncates its tables. Use a name with a `test` marker. |

Never point `pnpm test` at `parley`. The harness refuses a missing test URL, the development URL or a database name without a test marker.

### Environment settings

| Variable            | Purpose                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| `API_HOST`          | API bind address, default `127.0.0.1`                                                                   |
| `API_PORT`          | API port, default `3001`; the Vite proxy target uses it                                                 |
| `APP_ORIGIN`        | Exact frontend origin (for example `http://127.0.0.1:5173`), required by the API and migrations         |
| `DATABASE_URL`      | PostgreSQL URL for the development database, required by the API and `pnpm db:migrate`                  |
| `TEST_DATABASE_URL` | Separate test database URL (for example `.../parley_test`), required only by database integration tests |
| `POSTGRES_PASSWORD` | Compose PostgreSQL password                                                                             |
| `POSTGRES_PORT`     | Compose host port, default `5432`                                                                       |

Keep credentials in the ignored `.env` and change the example password outside local use. The API validates `API_HOST`, `API_PORT`, `DATABASE_URL` and `APP_ORIGIN` at startup. Session cookies are `HttpOnly`, host-only, `SameSite=Lax`, `Path=/` and become `Secure` when `APP_ORIGIN` uses `https://`. There is no CORS configuration: unsafe `/api` requests require the exact `APP_ORIGIN` and `application/json` content type.

## Run the demo

The [demo runbook](docs/implementation/demonstration-plan.md) gives the local setup, sample recipes, spoken demo script and fallback steps. It includes the `Asynchronous order processing` recipe with Queue and Worker nodes, labeled target-arrowhead connections and a comment pinned to `Order jobs`.

There is no seeder, importer or template. Create the demo diagrams once by hand from the runbook recipes in a shared workspace. Keep them for rehearsal and the demo.

## Commands

| Command                             | Purpose                                      |
| ----------------------------------- | -------------------------------------------- |
| `pnpm dev:web` / `pnpm dev:api`     | Start one app                                |
| `pnpm typecheck` / `pnpm lint`      | Static checks                                |
| `pnpm format` / `pnpm format:check` | Apply or check formatting                    |
| `pnpm test`                         | Vitest unit and PostgreSQL integration tests |
| `pnpm build`                        | Build both apps                              |
| `pnpm db:up` / `pnpm db:down`       | Start or stop Compose PostgreSQL             |
| `pnpm db:generate`                  | Generate Drizzle migration files             |
| `pnpm db:migrate`                   | Apply committed migrations to `DATABASE_URL` |
| `pnpm --filter @parley/api start`   | Run the built API                            |

Run the full check locally after setup:

```sh
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && git diff --check
```

`pnpm test` needs the disposable `parley_test` database and `TEST_DATABASE_URL`. The build reports an existing chunk-size warning for the React Flow bundle; it is not a failure.

## How it is built

- `apps/web` — React, TypeScript, Vite and React Flow editor and review interface.
- `apps/api` — Fastify and Node.js HTTP and WebSocket API, PostgreSQL access with Drizzle and committed migrations.
- `packages/shared` — Browser-safe TypeScript contracts shared by the web and API packages.
- `docs` — Product scope, design, architecture, decisions and handover records.

The web app and API share one origin. During development, Vite proxies `/api` and `/ws` to the API and keeps the browser's original `Origin` header. See the [API contracts](docs/architecture/api-contracts.md) and [diagram document](docs/architecture/diagram-document.md) for the data and route contracts.

## Documentation

Start at the [documentation router](docs/README.md). For current delivery state, see [project status](docs/handover/project-status.md) and the [development handover](docs/handover/development-handover.md).
