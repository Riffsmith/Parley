# Parley

Parley is a real-time collaborative technical design and troubleshooting workspace. The planned prototype links authenticated workspaces and persistent diagrams to multiplayer editing, presence, element discussions, named revisions and decision notes. See [requirements](docs/product/requirements.md).

React, TypeScript and Vite provide the frontend. Fastify and Node.js provide the API. PostgreSQL, React Flow and WebSockets are the adopted stack for later sessions. One origin and one backend instance keep deployment simple.

S0 established the scaffold. S1 added the PostgreSQL/Drizzle foundation, user and session migrations, authentication APIs and login/registration interfaces. S2A added the workspace/membership/diagram schema and migration, reusable resource authorization, authenticated backend APIs and shared browser-safe contracts. S2B added the authenticated application shell, workspace dashboard and creation dialog, protected workspace routes and a temporary workspace destination. S2C added the workspace interior, member and diagram interfaces and a read-only diagram record. S3A adds the validated, version-checked diagram document save API and shared save contract; there is still no canvas or editor. See the [session report](docs/handover/latest-session-report.md) for verification status and owner-host steps.

## Local setup

Fresh-checkout path (the full school-demo runbook, sample recipes, spoken script and fallback are in the [demo runbook](docs/implementation/demonstration-plan.md)):

1. Install Node 24 or newer (verified with Node 26.13.1), pnpm 12.20.0 or newer within major version 12 (verified with pnpm 12.29.0), and Docker with Compose (verified with Docker 29.10.2 and Compose 5.8.1). Ports 127.0.0.1:5432, 3001 and 5173 must be free.
2. Run `pnpm install` from the repository root.
3. Preserve any existing `.env` values; if the file does not exist yet, copy `.env.example` to `.env` and adjust local values. The example values are local-only placeholders, not real credentials; no cloud account is needed.
4. Start PostgreSQL with `pnpm db:up` and wait for the `postgres` container to report healthy (`docker compose ps`).
5. On a fresh database, create the separate disposable test database once (see [Database and migrations](#database-and-migrations)) and keep `TEST_DATABASE_URL` in `.env`.
6. Apply committed migrations explicitly with `pnpm db:migrate`. Startup never migrates or resets data.
7. Start `pnpm dev:api` and `pnpm dev:web` in separate foreground terminals. On the owner host, combined `pnpm dev` suspended Vite.
8. Open http://127.0.0.1:5173 as the project owner. The API listens at http://127.0.0.1:3001 by default. The Vite proxy forwards `/api` and `/ws` to the API using the browser's original `Origin` header.

Ready signs: the API terminal prints `Parley API listening at http://127.0.0.1:3001`; the Vite terminal prints `Local: http://127.0.0.1:5173/`; `curl -fsS http://127.0.0.1:3001/api/health` and `curl -fsS http://127.0.0.1:5173/api/health` both return `{"status":"ok"}`; and the login page loads at http://127.0.0.1:5173.

Database roles: the demo/development database is `parley` in `DATABASE_URL`, stored in the persistent `parley-db` Compose volume and never truncated by tests. The disposable test database is `parley_test` in `TEST_DATABASE_URL`; only the test harness migrates it and clears its tables between integration tests. Never point tests at the demo database, and do not clear the Compose volume.

Environment settings:

| Variable            | Purpose                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| `API_HOST`          | API bind address, default `127.0.0.1`                                                                   |
| `API_PORT`          | API port, default `3001`; the Vite proxy target uses it                                                 |
| `APP_ORIGIN`        | Exact frontend origin (for example `http://127.0.0.1:5173`), required by the API and migrations         |
| `DATABASE_URL`      | PostgreSQL URL for the development database, required by the API and `pnpm db:migrate`                  |
| `TEST_DATABASE_URL` | Separate test database URL (for example `.../parley_test`), required only by database integration tests |
| `POSTGRES_PASSWORD` | Compose PostgreSQL password                                                                             |
| `POSTGRES_PORT`     | Compose host port, default `5432`                                                                       |

Keep credentials in the ignored `.env` and change the example password outside local use. The API validates `API_HOST`, `API_PORT`, `DATABASE_URL` and `APP_ORIGIN` at startup. Session cookies are `HttpOnly`, host-only, `SameSite=Lax`, `Path=/` and become `Secure` automatically when `APP_ORIGIN` is `https://...`. There is no CORS configuration: unsafe `/api` requests require the exact `APP_ORIGIN` and `application/json` content type.

## Database and migrations

Start PostgreSQL with `pnpm db:up` if it is not already running. Create the isolated test database once on the owner host (skip if it already exists):

```sh
docker compose exec postgres psql -U parley -d postgres -c 'CREATE DATABASE parley_test;'
```

Add `TEST_DATABASE_URL` to the existing `.env` if missing (do not replace existing values), using the same credentials as `DATABASE_URL` but the `parley_test` database:

```sh
TEST_DATABASE_URL=postgresql://parley:parley-local-only@127.0.0.1:5432/parley_test
```

Apply migrations to the development database explicitly; startup never migrates or resets data:

```sh
pnpm db:migrate
docker compose exec postgres psql -U parley -d parley -c '\dt'
docker compose exec postgres psql -U parley -d parley -c '\d users'
docker compose exec postgres psql -U parley -d parley -c '\d sessions'
```

The committed migrations create `users`, `sessions`, `workspaces`, `workspace_memberships`, `diagrams`, `diagram_operation_receipts`, `diagram_threads` and `diagram_thread_replies` plus Drizzle's migration metadata table; `0001_real_loners.sql` preserves existing S1 rows. Generate future migrations after schema edits with `pnpm db:generate` (committed files live in `apps/api/db/migrations/`). Database integration tests run the committed migrations against `TEST_DATABASE_URL` and only truncate that isolated test database; the harness refuses a missing URL, the development URL, or a database name without a test marker. Vitest runs test files sequentially (`fileParallelism: false`) because database suites share that isolated database.

## Authentication

Implemented routes (all JSON; see [API contracts](docs/architecture/api-contracts.md)):

| Route                                                           | Result                                                                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `POST /api/auth/register`                                       | `201 {user}` and starts a session cookie; `400` validation; `409` duplicate email                                  |
| `POST /api/auth/login`                                          | `200 {user}` and a fresh session cookie; `400` validation; `401` generic invalid credentials                       |
| `GET /api/auth/session`                                         | `200 {user}` for a valid cookie; `401` when missing, invalid or expired                                            |
| `POST /api/auth/logout`                                         | `204`, deletes the session row and clears the cookie; idempotent                                                   |
| `GET /api/health`                                               | `200 {"status":"ok"}` (public)                                                                                     |
| `GET /api/workspaces`                                           | `200 {workspaces}` accessible owned/shared workspaces                                                              |
| `POST /api/workspaces`                                          | `201 {workspace}` with atomic owner membership; `400` validation                                                   |
| `GET /api/workspaces/:id`                                       | `200 {workspace}` for members; `404` inaccessible/nonexistent; `400` invalid id                                    |
| `GET /api/workspaces/:id/members`                               | `200 {members}` for members; `404` inaccessible/nonexistent                                                        |
| `POST /api/workspaces/:id/members`                              | `201 {member}` owner adds existing registered email; `403` ordinary member; `404` unknown user; `409` duplicate    |
| `GET /api/workspaces/:id/diagrams`                              | `200 {diagrams}` for members; `404` inaccessible/nonexistent                                                       |
| `POST /api/workspaces/:id/diagrams`                             | `201 {diagram}` with valid empty document; `400` validation; `404` inaccessible workspace                          |
| `GET /api/workspaces/:workspaceId/diagrams/:diagramId`          | `200 {diagram}` with matching parent/workspace membership; `404` mismatch/outsider                                 |
| `PUT /api/workspaces/:workspaceId/diagrams/:diagramId`          | `200 {diagram}` after a version-checked save; `409` stale version; `400` invalid document; `404` mismatch/outsider |
| `GET /api/diagrams/:id`                                         | `200 {diagram}` for members of its parent workspace; `404` outsider/nonexistent                                    |
| `GET /api/workspaces/:workspaceId/diagrams/:diagramId/threads`  | `200 {threads}` with nested replies for members; `404` outsider/mismatched                                         |
| `POST /api/workspaces/:workspaceId/diagrams/:diagramId/threads` | `201 {thread}` anchored to an existing node/edge; `400` validation/anchor; `404` outsider/mismatched               |
| `POST .../threads/:threadId/replies`                            | `201 {reply}`; `404` unknown/foreign thread                                                                        |
| `POST .../threads/:threadId/resolve`                            | `200 {thread}` terminal and idempotent; `404` unknown/foreign thread                                               |

Passwords are stored as salted scrypt hashes. Session tokens are random 32-byte values delivered only in the cookie; PostgreSQL stores their SHA-256 hashes with a seven-day absolute expiry. Unsafe `/api` requests require the exact `APP_ORIGIN` and a JSON content type, and register/login are rate limited to 20 attempts per minute per IP. Registration automatically signs the new user in.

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
| `pnpm --filter @parley/api start`   | Run built API                                |

`pnpm test` requires `TEST_DATABASE_URL` in the environment or the root `.env`. See the [latest session report](docs/handover/latest-session-report.md) for the S2B owner-host verification checklist and screenshot requests. Start with the [documentation router](docs/README.md) or [handover](docs/handover/development-handover.md).
