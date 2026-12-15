# diagram persistence

Status: accepted  
Date: 2026-12-15

**Context and problem.** Durable graph and review data.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** Normalized graph tables or JSONB.

**Chosen approach.** Store current graph as JSONB with a server-managed version and relational review records.

**Reasoning.** Atomic snapshots and simple loading.

**Consequences and trade-offs.** Lock document writes and validate references in service.

**Implementation notes (S2A).** `diagrams.document` is JSONB and `diagrams.version` is an integer constraint `>= 1`. Creation stores the valid empty v1 document `{schemaVersion: 1, version: 1, nodes: [], edges: []}` with column and embedded versions equal at 1. Future accepted mutations must update both atomically under a row lock; no mutation endpoints exist in S2A.

**Reconsider when.** Document sizes or write contention exceed prototype needs.

**Related.** [Technical contract](../architecture/diagram-document.md).
