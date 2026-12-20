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

**Implementation notes (S5A).** Adopt the seven bounded operation forms in the [operation persistence contract](../architecture/realtime-protocol.md#operation-persistence-contract). The backend derives version from the locked row, uses last-accepted-write for supplied fields and returns a conflict for missing targets. A durable receipt stores the canonical operation and original version. The replay indicator lets the S5B adapter skip a duplicate broadcast.

**Implementation notes (S5B).** Implement `/ws` with `@fastify/websocket`, exact `APP_ORIGIN` and `parley_session` checks before upgrade, and a live session recheck inside every join and operation. Rooms are in-memory and diagram-scoped. A per-diagram serial queue orders join snapshots, commits/acknowledgements/broadcasts and leaves, so broadcasts follow commit order and a join cannot miss or reorder an in-flight commit. Operations reuse `applyDiagramOperation`; only a new committed operation is acknowledged and broadcast, and replays return the original receipt without rebroadcast. HTTP PUT keeps its expected-version contract and is not broadcast, so a PUT during an active room can create a version gap; the wire contract exposes the authoritative version and clients resync by rejoining. Oversized frames close with `1009`; ordinary invalid or rejected messages keep the socket open. Presence remains S7.

**Implementation notes (S6B).** The shipping React Flow editor now writes only through the S6A realtime client and the S5B socket. HTTP metadata requests do not seed graph state; the authorized snapshot supplies the initial graph and version. Local intents map to the seven S5A operations and are kept as an ordered overlay separate from the confirmed graph, with one operation in flight at a time. Acknowledgements confirm receipt only; broadcasts update confirmed state and Saved appears only when the confirmed version includes the accepted operation. Replays resolve without broadcast or version rollback. On denial, conflict, close or resync-required, unconfirmed work stays visible and the user gets an explicit Resync or Reconnect action; unknown outcomes are never replayed automatically and HTTP PUT is never used as a fallback. A fresh snapshot is authoritative and drops unconfirmed overlays with a visible notice. Session expiry uses the existing auth path, and route/account changes close the scoped client.

**Implementation notes (S7A).** Transient connection failures now use bounded automatic reconnect with exponential backoff, a cap and jitter, one retry timer per diagram/account client, and an explicit manual Retry only after attempts are exhausted. Expired sessions, denied joins, protocol close codes and resync-required/malformed conditions are never retried automatically. The last confirmed graph stays visible read-only while disconnected or rejoining; durable edits wait for a fresh authorized snapshot and never fall back to HTTP PUT. Fresh-snapshot reconciliation keeps a separate recovery record: acknowledged operations whose receipt is covered by the snapshot version settle, unknown sent operations are never inferred or replayed, and never-sent queued work plus safe dirty inspector text is retained with a concise notice and explicit Dismiss action. No protocol message, server endpoint, database change or presence feature was added; S7B reuses the client states and cleanup hooks.

**Implementation notes (S7B).** Room-scoped presence uses one ephemeral entry per authorized connection and one visible roster item per account. The authenticated server sends safe display names and assigns fresh connection IDs on join. Flow coordinates and bounded, validated selection IDs travel on the existing socket. Socket ping/pong bounds silent disconnect cleanup. Presence does not participate in durable commits or version reconciliation.

**Implementation notes (member removal).** Workspace membership removal reuses the terminal editor failure path but adds a distinct `ACCESS_REVOKED` error and close code `4403`. After the membership-delete transaction commits, each diagram room in that workspace runs targeted revocation in its serial queue: only that user's sockets (multiple tabs and rooms, across the same workspace) receive the terminal error and close, and their presence is withdrawn before other members continue editing. Whole-room deletion is reserved for diagram/workspace deletion (`DELETED`/`4404`). Other members and rooms in other workspaces stay connected; a rolled-back transaction performs no revocation; a failed edit or server-side stale membership check never broadcasts. The affected editor clears graph, review and pending state, never marks discarded work Saved, never reconnects and links back to the workspace list. Re-adding the member requires a fresh editor connection and never revives the old socket or replays discarded edits. This remains single-process in-memory behavior.
