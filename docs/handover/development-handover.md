# Development handover

S1 database foundation and authentication are ACCEPTED. S2A (workspace, membership and diagram backend) is `IMPLEMENTED_AWAITING_USER_VERIFICATION`: automated checks, real-PostgreSQL integration tests and migration-preservation verification passed in the agent sandbox, but owner-host migration/test confirmation and acceptance remain pending. The parent S2 session is not accepted and S2B is NOT_STARTED. Read the [latest report](latest-session-report.md) for exact contracts, file inventory, verification evidence and owner-host commands.

## What exists now

- Backend S1: validated config (`apps/api/src/config.ts`), Drizzle schema/client/migrator (`apps/api/src/db/`), committed S1 migration `apps/api/db/migrations/0000_legal_blink.sql` (unchanged), auth modules (`apps/api/src/auth/`), Fastify composition (`src/app.ts`) and lifecycle/shutdown (`src/server.ts`).
- Backend S2A:
  - Schema/migration: `apps/api/src/db/schema.ts` adds `workspaces`, `workspace_memberships` (unique `(workspace_id, user_id)`), `diagrams` (JSONB `document`, integer `version`); committed migration `apps/api/db/migrations/0001_real_loners.sql` with Drizzle metadata.
  - Resource authorization: `apps/api/src/access/resource-access.ts` (`findWorkspaceAccess`, `findDiagramAccess`) and `apps/api/src/access/errors.ts`; ownership comes only from `workspaces.owner_id`, membership rows include the owner, role is derived.
  - Workspace/membership: `apps/api/src/workspaces/{validation,service,routes}.ts`. Owner-only add-by-email uses normalized S1 email rules and database uniqueness for duplicates/concurrency.
  - Diagrams: `apps/api/src/diagrams/{document,validation,service,routes}.ts`. Creation initializes `{schemaVersion: 1, version: 1, nodes: [], edges: []}` stored in JSONB with `diagrams.version = 1`.
  - Routes registered in `apps/api/src/app.ts`: workspace list/create/get, member list/add, workspace diagram list/create, `GET /api/workspaces/:workspaceId/diagrams/:diagramId` and `GET /api/diagrams/:id`, all authenticated via existing `createRequireAuth`, with global origin/JSON guard and sanitized error envelope.
- Shared: `packages/shared/src/index.ts` holds S1 auth types plus S2A browser-safe types (`WorkspaceRole`, `WorkspaceSummary`, `WorkspaceMember`, `CreateWorkspaceRequest`, workspace response types, `DiagramDocument`/node/edge types, `DiagramSummary`, `DiagramDetail`, diagram request/response types, `workspaceLimits`, `diagramLimits`).
- Frontend: unchanged from S1 (lightweight history router, `AuthProvider`, login/register/landing pages, reusable auth components, Tailwind v4 tokens). No S2B/S2C UI exists.
- Tests: `apps/api/test/workspaces.integration.test.ts` (15 real-PostgreSQL tests) added; existing 31 S1 tests preserved. `apps/api/test/test-database.ts` truncates the new tables and `vitest.config.mts` sets `fileParallelism: false` so database suites sharing `parley_test` do not race.

## Owner-host verification status

The S2A agent sandbox had no browser and no runtime subagent tool. It verified migrations and tests against real PostgreSQL using temporary/isolated test databases, dropped its temporary databases, left the development `parley` database untouched, and did not modify `apps/web/`. On the owner host, confirm `pnpm db:migrate` preserves S1 data, inspect the new tables and run `pnpm test` (see exact commands and expected results in the latest report). S2A has no visual acceptance requirement and no screenshots are requested.

## Starting S2B when separately authorised

Do not start S2B from S2A. Once the owner accepts S2A, S2B should add the protected application shell and workspace dashboard consuming the S2A API, reusing `apps/web/src/auth/AuthContext.tsx`, the existing history router (`apps/web/src/router.tsx`), S1 components/tokens (`apps/web/src/components/*`, `apps/web/src/styles/index.css`) and the shared S2A types. Relevant design docs: `docs/design/design-system.md`, `docs/design/information-architecture.md`, `docs/design/interaction-specifications.md`, `docs/architecture/frontend-architecture.md`, `docs/product/user-workflows.md`; load `.agents/skills/frontend-design/SKILL.md` for frontend design work. Keep ownership/membership enforcement server-side; links and IDs never confer access.
