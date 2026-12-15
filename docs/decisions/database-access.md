# database access

Status: accepted  
Date: 2026-12-15

**Context and problem.** Reproducible persistence.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** Raw SQL versus Drizzle with pg.

**Chosen approach.** Use Drizzle ORM with pg and committed migrations starting S1.

**Reasoning.** Typed queries and explicit SQL history.

**Consequences and trade-offs.** Tooling compatibility must be verified in S1.

**Implementation notes (S1).** Verified with drizzle-orm 0.45.4, pg 8.23.1 and drizzle-kit 0.31.11: `pnpm db:generate` emits committed SQL/meta into `apps/api/db/migrations/`, and `pnpm db:migrate` applies committed migrations explicitly against `DATABASE_URL` (verified against the isolated `parley_test` database). Node's built-in `--env-file-if-exists=../../.env` remains the single server environment loader.

**Reconsider when.** Verified incompatibility.

**Related.** [Technical contract](../architecture/database-model.md).
