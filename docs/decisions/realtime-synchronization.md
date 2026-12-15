# realtime synchronization

Status: accepted  
Date: 2026-12-15

**Context and problem.** Concurrent editing.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** Full document replacement, CRDT or operations.

**Chosen approach.** Use @fastify/websocket with server-authoritative element operations and in-memory presence.

**Reasoning.** Preserves independent edits with one durable writer.

**Consequences and trade-offs.** Single server and explicit resync.

**Reconsider when.** Requirement for offline or multi-instance operation.

**Related.** [Technical contract](../architecture/realtime-protocol.md).
