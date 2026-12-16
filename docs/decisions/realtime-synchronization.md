# realtime synchronization

Status: accepted  
Date: 2026-12-15

**Context and problem.** Concurrent editing.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** Full document replacement, CRDT or operations.

**Chosen approach.** Use @fastify/websocket with server-authoritative element operations and in-memory presence.

**Reasoning.** Preserves independent edits with one durable writer.

**Consequences and trade-offs.** Single server and explicit resync.

**Implementation notes (S3A).** Day 1 editing persists through the version-checked full-document save in `apps/api/src/diagrams/service.ts`; validation lives in `diagrams/validation.ts`. S5 operations must call that same validation and locked persist path, adding operation idempotency/receipts around it, rather than introducing a second PostgreSQL write path. The protocol's element-level operations and conflict rules are not implemented in S3A.

**Reconsider when.** Requirement for offline or multi-instance operation.

**Related.** [Technical contract](../architecture/realtime-protocol.md).
