# revision history

Status: accepted  
Date: 2026-12-15

**Context and problem.** Review previous designs.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** Event replay or immutable snapshots.

**Chosen approach.** Save named snapshots with author, time and committed document version. Compare by stable ID into added, removed and modified nodes and edges. Open snapshots read-only.

**Reasoning.** Low cost for prototype and understandable review.

**Consequences and trade-offs.** Snapshots duplicate JSONB. No restore or branching.

**Reconsider when.** Verified storage scaling issue or authorized restore.

**Related.** [Technical contract](../architecture/database-model.md).
