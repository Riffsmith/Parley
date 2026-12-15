# Database

PostgreSQL access uses Drizzle ORM with `pg` (see the [database access decision](../../../docs/decisions/database-access.md)) and committed SQL migrations.

- Schema: `src/db/schema.ts` (`users`, `sessions`, `workspaces`, `workspace_memberships`, `diagrams`).
- Drizzle config: `drizzle.config.ts`.
- Committed migrations: `db/migrations/` (generated SQL, snapshot and journal):
  - `0000_legal_blink.sql` (S1, unchanged): `users` and `sessions`.
  - `0001_real_loners.sql` (S2A): `workspaces`, `workspace_memberships` with unique `(workspace_id, user_id)`, and `diagrams` with JSONB document and integer version.
- Pool, lifecycle and Drizzle instance: `src/db/client.ts`.
- Explicit migration runner: `src/db/migrate.ts`.

Commands (run from the repository root; `pnpm db:migrate` loads the root `.env`):

- Generate a migration after changing the schema: `pnpm db:generate`
- Apply committed migrations: `pnpm db:migrate`
- Inspect tables: `docker compose exec postgres psql -U parley -d parley -c '\dt'`
- Inspect S2A tables: `docker compose exec postgres psql -U parley -d parley -c '\d workspaces'` (likewise `workspace_memberships` and `diagrams`)

Migrations are explicit and never drop or reset data, and application startup does not run them. The S2A migration was verified to preserve existing S1 users and sessions. Seed scripts are pending and must target a disposable or explicitly designated demo database.
