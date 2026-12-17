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

**Implementation notes (S3A).** The Day 1 write contract is one full-document replacement: `PUT /api/workspaces/:workspaceId/diagrams/:diagramId` with `{document}`. The embedded `document.version` is the client's expected version, checked against the locked row in the same transaction that writes. The server commits row and document version `+ 1` together and returns the committed detail. This is the smallest contract that satisfies the accepted JSONB/version decision and avoids a second write path. S5 must reuse the same validation and locked-write service for element operations rather than persisting JSONB separately; operation receipts and element-level conflict rules remain S5 work. A stale version maps to `409 VERSION_CONFLICT` with no write.

**Implementation notes (post-MVP resize).** Node corner resizing adds only the optional canonical `size: {width, height}` field inside the existing JSONB v1 document and extends `node.patch` with optional `size`/`position` geometry fields. Legacy documents without `size` remain valid and render at the shared default 160×56 box. No database migration or second write path is needed; the live socket operation and existing HTTP save validation stay authoritative.

**Implementation notes (post-MVP custom node borders).** Custom node borders extend the existing optional node `colorToken` value domain with canonical uppercase `#RRGGBB` in addition to unchanged preset tokens; edges stay preset-only. The value remains inside the validated JSONB v1 document and travels through the existing HTTP save and live `node.patch` paths, so there is no second writer, schema change or database migration. Switching to a preset or Default overwrites or clears the same field, existing snapshots stay valid, and the renderer accepts only validated canonical HEX or known tokens. See the [technical contract](../architecture/diagram-document.md).

**Reconsider when.** Document sizes or write contention exceed prototype needs.

**Related.** [Technical contract](../architecture/diagram-document.md).

**Implementation notes (S5A).** Migration `0002_diagram_operation_receipts.sql` adds one table with a composite primary key of diagram, actor and operation ID. The shared row-lock transaction checks membership after obtaining the lock, validates the resulting document and advances both versions. A new operation inserts its receipt in that same transaction. Replay reads the receipt under the same diagram lock and returns its original version after the transaction completes.
