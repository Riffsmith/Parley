# realtime protocol

S5B implements the authenticated `/ws` transport, diagram-scoped in-memory rooms, authoritative snapshots, ordered broadcasts and durable operation receipts. S6B wires the browser editor to this transport as the only graph write path. S7A adds bounded automatic recovery after transient connection failures and fresh-snapshot reconciliation of unconfirmed local work. S7B adds diagram-scoped presence, cursors and selection indicators on the same socket.

## Connection, authentication and origin

- **URL:** `ws://127.0.0.1:3001/ws` directly against the API. Through the Vite development proxy use `ws://127.0.0.1:5173/ws`; the proxy forwards `/ws` and keeps the browser's original `Origin`. Production uses the same origin as the app.
- **Authentication:** the existing `parley_session` cookie sent on the upgrade request. No token is accepted in the URL or in messages.
- **Origin:** the upgrade `Origin` header must exactly equal `APP_ORIGIN`. A missing or different origin is rejected before upgrade with HTTP `403 {error:{code:"FORBIDDEN_ORIGIN",message:"Request origin is not permitted."}}`. A missing, invalid or expired session is rejected before upgrade with HTTP `401 {error:{code:"UNAUTHENTICATED",message:"Sign in to continue."}}`. Rejected upgrades open no socket and expose no diagram.
- **Live session checks:** join and every operation re-resolve the session token in PostgreSQL. Expiry or logout sends an error `UNAUTHENTICATED` (correlated to the operation ID when available) and then closes the socket with code `4401`. Possession of an open socket never bypasses the session boundary. Idle sockets are rechecked on their next join or operation; proactive idle-session closure remains future work.
- **Live membership checks:** workspace member removal commits the membership delete before signalling the single-process hub. Each workspace diagram room then runs revocation in its serial queue, disconnecting only that user's sockets in that workspace (including multiple tabs and multiple diagram rooms) with error `ACCESS_REVOKED` and close code `4403`, withdrawing their presence and leaving other members, other rooms and other workspaces connected. The room itself is not deleted. Join or operation work queued ahead of revocation runs before it; a join or edit that reaches its membership check after commit fails, and a queued edit rejected on a stale check still has its socket closed by the recorded workspace/diagram association. A failed or rolled-back removal calls no revocation.
- **Frame bound:** 64 KiB (`realtimeLimits.maxFrameBytes`). A larger frame is rejected by the transport with close code `1009`; there is no error message, mutation or broadcast.
- **One room per connection:** a successful new join leaves the previous diagram room first and sends a fresh snapshot for the new pair. A denied join leaves any existing membership unchanged.

## Client messages

Client frames are UTF-8 JSON text with exact keys. Binary frames receive `INVALID_MESSAGE` and do not close the socket.

### Join

`{"type":"join","workspaceId":"<uuid>","diagramId":"<uuid>"}`

The server authorizes the exact workspace/diagram pair through workspace membership and the diagram's parent workspace before exposing a snapshot or joining the room. Outsiders, missing diagrams and mismatched pairs all receive the identical non-disclosing `NOT_FOUND` error (`"Diagram not found."`), no snapshot and no room membership. The socket stays open.

On success the server registers the connection in the diagram's room queue and sends the authoritative state before any later broadcast:

```json
{
  "type": "snapshot",
  "workspaceId": "...",
  "diagramId": "...",
  "version": 4,
  "document": { "schemaVersion": 1, "version": 4, "nodes": [], "edges": [] }
}
```

`document` is the committed v1 document and `version` equals `document.version`. A separate `participants` frame follows the snapshot. Sending join again is the documented resync path and returns a fresh snapshot.

### Leave

`{"type":"leave"}`

Idempotent; no response. Removes the connection from its room. Later operations return `NOT_JOINED`.

### Operation

`{"type":"operation","operation":{"opId":"...","kind":"...","payload":{...}}}`

The `operation` value is exactly the [operation persistence contract](#operation-persistence-contract) envelope. The actor is always the live session user; `actorId`, `workspaceId` or `diagramId` supplied in the message are never trusted and extra keys are rejected. The server delegates validation, access checks, locked persistence and receipts to `applyDiagramOperation`; the transport layer never edits the graph.

After a new committed operation the sender receives an acknowledgement and all room members, including the sender, receive a broadcast:

```json
{
  "type": "ack",
  "opId": "op-1",
  "receipt": {
    "operation": { "opId": "op-1", "kind": "node.patch", "payload": {} },
    "version": 5
  },
  "replayed": false
}
```

```json
{
  "type": "broadcast",
  "opId": "op-1",
  "version": 5,
  "operation": { "opId": "op-1", "kind": "node.patch", "payload": {} }
}
```

The acknowledgement and broadcast are sent only after the database commit and carry the server-assigned version and the canonical operation. A node-delete broadcast carries the node ID and implies atomic incident-edge removal on peers.

### Errors

`{"type":"error","opId":"op-1"|null,"error":{"code":"...","message":"..."}}`

The envelope is sanitized and consistent with the HTTP API. Ordinary rejected edits never broadcast and never close a healthy socket.

| Code                | Cause                                                                                  | Socket       |
| ------------------- | -------------------------------------------------------------------------------------- | ------------ |
| `INVALID_MESSAGE`   | Malformed JSON, binary frame, unknown type, wrong envelope, bad join IDs or extra keys | Stays open   |
| `INVALID_OPERATION` | S5A operation validation or resulting v1 document validation failed                    | Stays open   |
| `NOT_JOINED`        | Operation sent before join or after leave                                              | Stays open   |
| `NOT_FOUND`         | Non-disclosing join/operation access denial; a failed operation also leaves the room   | Stays open   |
| `CONFLICT`          | S5A operation conflict: missing target/endpoint, occupied ID, altered opId reuse, etc. | Stays open   |
| `ACCESS_REVOKED`    | Workspace membership removed; the diagram may still exist for other members            | Close `4403` |
| `UNAUTHENTICATED`   | Session expired or revoked                                                             | Close `4401` |
| `INTERNAL_ERROR`    | Unexpected failure; commit outcome uncertain. Retry with the same opId.                | Stays open   |

The browser client treats `ACCESS_REVOKED` and close `4403` as terminal access loss, distinct from `DELETED`/`4404`: it clears the protected graph, pending edits and drafts, never shows Saved for discarded work, never reconnects from that editor and offers the workspace list instead of the removed workspace. Diagram and workspace deletion keep the whole-room eviction and `DELETED` path.

## Ordering, replay and recovery

- **Per-diagram queue:** `apps/api/src/realtime/rooms.ts` serializes join snapshot reads, operation commits/acknowledgements/broadcasts and membership changes for one diagram. Concurrent socket submissions commit and broadcast in queue order. Broadcast order therefore matches commit order.
- **Snapshot-to-live transition:** a join arriving during an in-flight operation waits behind it; the snapshot includes that commit and no earlier broadcast is sent to the joining member. If the join runs first, later commits broadcast after its snapshot. No commit is missed or delivered out of order.
- **Replay:** an exact repeat of the same operation by the same actor on the same diagram returns the original accepted receipt with `replayed: true`. It does not mutate the graph, advance the version or broadcast again. Replaying an existing opId with an altered value returns `CONFLICT`. Replay returns the original receipt even if later edits removed the target. Receipts are keyed by diagram, actor and opId.
- **HTTP PUT coexistence:** HTTP Save keeps its expected-version contract and is not broadcast. A PUT committed while a room is active can therefore create a version gap: for example, a room that last saw version 3 can receive a socket broadcast for version 5 after a PUT committed version 4. The wire contract exposes the authoritative version on every snapshot and broadcast. Clients must apply only contiguous versions (`version === lastKnownVersion + 1`); any gap (or non-increasing version) triggers a rejoin, whose snapshot returns the authoritative state and current version. Do not assume every version came from a socket.
- **Disconnects:** a close, error or leave removes room membership and deletes the room when empty. An operation already executing may still commit and broadcast to remaining peers; an operation still queued from a closed socket is not applied and may be retried with the same opId.
- **Retries after uncertain failure:** on `INTERNAL_ERROR` the client keeps the original opId and retries. If the first attempt committed, the retry replays the receipt; if it rolled back, the retry applies normally.

## Operation persistence contract

The operation envelope is exactly `{opId, kind, payload}`. Operation IDs are 1–128 characters from `A–Z a–z 0–9 _ -`; clients generate fresh IDs and preserve them on retry. The authenticated caller supplies actor, workspace and diagram separately. Operations carry no expected version, and each new acceptance advances the current locked version by one. HTTP Save retains its expected-version check.

| Kind          | Payload                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------- |
| `node.create` | `{node}` with a complete v1 node                                                               |
| `node.move`   | `{id, position: {x, y}}` after drag completion                                                 |
| `node.patch`  | `{id, changes}` with one or more of `label`, `shape`, `colorToken`, `position`, `size`, `fill` |
| `node.delete` | `{id}`                                                                                         |
| `edge.create` | `{edge}` with a complete v1 edge                                                               |
| `edge.patch`  | `{id, changes}` with one or more of `label`, `colorToken`                                      |
| `edge.delete` | `{id}`                                                                                         |

Omitted patch fields stay as they were. `colorToken: null` clears an optional color. For nodes, `colorToken` is either an existing preset token or a canonical uppercase `#RRGGBB` custom border color; edge colors accept preset tokens only. Setting a preset token or `null` replaces or clears a custom node border. Empty labels are valid strings. For edge patches, `label: null` clears the optional label. Node type, element IDs and edge endpoints cannot be patched. A node's optional `size` is `{width, height}` within the shared bounds (legacy nodes without `size` keep default dimensions); `node.patch` may update `size` and `position` together as one atomic geometry change, and it never touches omitted fields such as `label`. A missing target (including repeated delete under a fresh op ID), a missing endpoint or a currently occupied element ID is a conflict. Node delete removes incident edges atomically. Clients must generate fresh element IDs and never reuse retired IDs, as with full-document saves.

Shape-only `node.patch` accepts `fill` as `"none"`, a known fill preset, a canonical uppercase opaque `#RRGGBB`, or `null` to remove the setting and restore Solid/Default. A Fill change merges under the same write lock as border and geometry edits and preserves every omitted field. See the [diagram document contract](diagram-document.md).

When present, `edge.create` carries `sourceSide` and `targetSide` as `"left"` or `"right"`. The canonical operation and snapshots retain the chosen sides. Sides are outside the `edge.patch` field set, so later label, color and arrowhead edits preserve them. Empty basic-shape labels use the existing `node.create` or `node.patch` label field and remain empty through synchronization.

The durable receipt contains the canonical operation and its accepted version. Object key order does not affect replay equality. Access is checked before receipt lookup. Exact replays return the original version and operation with a replay indicator, even if subsequent edits removed the target. The canonical delete operation implies the same incident-edge cleanup on peers. The transport acknowledges a replay without broadcasting it again.

## Editor integration (S6B)

- **Socket-only writes:** `apps/web/src/diagrams/liveEditor.ts` wraps `DiagramRealtimeClient`. HTTP metadata requests may supply the workspace and diagram name, but the editor takes its initial graph and version only from the authorized socket snapshot. The live editor never calls HTTP PUT and has no PUT fallback; the existing HTTP API is unchanged.
- **Local overlay and ordering:** palette placement, drag-end moves, connections, deletion and Properties edits become the seven S5A operations in `intents.ts`; corner-drag resizing uses `nodeResize.ts` to send one `node.patch` with canonical size and, when needed, position at drag end. The controller keeps an ordered local overlay separate from the confirmed graph and sends one operation at a time. Intermediate pointer positions and resize previews are never sent; a node move is sent at drag end. Multi-selection deletion sends selected node deletes in document order, then selected edge deletes whose endpoints remain.
- **Acknowledgement and broadcast:** an ack confirms receipt only. Broadcasts update the confirmed graph, and Saved is shown only after the confirmed version includes the accepted operation. Broadcast-before-ack and duplicate/older broadcasts never apply an edit twice or roll the version back. A replay ack resolves without a broadcast and does not roll back. Remote broadcasts update the draft without being fed back into submit.
- **Uncertainty and resync:** on denial, conflict, close or resync-required, unconfirmed operations stay visible with a count and an explicit Resync or Reconnect action. Unknown outcomes are never replayed automatically. A fresh snapshot after explicit resync/reconnect is authoritative and drops unconfirmed overlays with a visible notice instead of silently overwriting remote work. Session expiry routes through the existing auth expiry path; join denial remains non-disclosing.
- **Scope and cleanup:** the controller is scoped to workspace, diagram and signed-in user. Route or account changes unsubscribe, stop the controller and close the socket, and stale events cannot update the next editor. Offline queues and merge tooling remain out of scope.

## Connection recovery (S7A)

- **No protocol or server change:** S7A uses the existing join/snapshot, ack and broadcast messages. No new message type, database table, migration or HTTP fallback was added. The server contract already exposes the authoritative version on each snapshot and the accepted version on each acknowledgement, which is enough to settle an acknowledged edit whose broadcast was missed. An unknown send outcome cannot be settled from the snapshot alone without inferring success from graph content; the client therefore reports it instead of replaying it.
- **Bounded retry:** the typed realtime client retries eligible transient failures with exponential backoff capped by `maxDelayMs` and bounded jitter. Defaults are four attempts, 500 ms base, 8 s cap and 0.25 jitter; the policy, random source and timers are injectable for deterministic tests. Each scoped client (one diagram and account) owns at most one connection attempt and one retry timer. Terminal failures are never retried: expired/revoked sessions (`UNAUTHENTICATED`/`4401`), denied joins (`NOT_FOUND`), protocol close codes (`1008`, `1009`) and malformed/server-state resync conditions. The client exposes `idle`, `connecting`, `reconnecting`, `ready`, `unavailable` and `resync-required` states. Pending retries are cancelled by `disconnect()`, unmount/route cleanup, account change, terminal failure, explicit resync, successful snapshot or `resync()`.
- **Read-only retention:** during `reconnecting` and after retry exhaustion the client keeps the last confirmed diagram (`getConfirmed()` and the client state) only while access remains valid. The editor keeps that graph visible read-only: pan, zoom and selection stay available, while durable palette, drag, connect, delete and Properties mutations stay disabled until a fresh authorized snapshot. Session expiry and denied joins clear the confirmed graph and local drafts.
- **Fresh-snapshot reconciliation:** a fresh snapshot after resync or automatic recovery replaces the authoritative graph and clears the local overlay. The controller keeps a separate recovery record with three categories:
  - **settled:** the server accepted the exact operation at receipt version `V` and the fresh snapshot is at version `>= V`. This covers acknowledged edits whose broadcasts were missed; they are reconciled without replay.
  - **unknown:** the operation was sent without a confirmed receipt (connection lost while sending, or `INTERNAL_ERROR`/connection rejection). Its outcome is never inferred from graph similarity, its operation ID is never reused or regenerated, and it is never replayed automatically.
  - **never-sent:** operations that were queued locally and never sent. They are not silently dropped; the recovery record reports them.
    Dirty Properties label text stays local in the inspector against the confirmed value where safe. The editor shows a concise recovery notice for unknown/never-sent work with an explicit Dismiss action, does not overlay uncertain edits on the recovered graph, and keeps the leave warning for active pending operations, recovered unconfirmed work and dirty property text until dismissed or superseded.
- **Version gaps and malformed frames:** a non-contiguous or stale broadcast still enters `resync-required` on the same socket, keeps the last confirmed graph visible read-only and applies no further broadcasts. Explicit `resync()` sends one documented `join`; the resulting snapshot resumes contiguous consumption. Malformed frames enter the same state without an automatic resync loop. S7A does not auto-resync that state.
- **S7B reuse:** the client exports the reconnect policy helpers, `isTransientRealtimeFailure`, the `reconnecting` state fields (`attempt`, `maxAttempts`, `confirmed`, `reason`, `closeCode`) and recovery cleanup through `disconnect()`. `LiveDiagramEditor` exposes `recovery`, `recoveryUnconfirmedCount`, `reconnectAttempt`, `reconnectMaxAttempts`, `dismissRecovery()` and the existing `resync()`/`reconnect()` actions. Presentation exposes the `reconnecting` status kind and `retry` action. Presence uses the same scoped socket and clears on leaving the ready state.

## Ephemeral presence

After the authoritative snapshot, the server sends `participants` for the current diagram, then sends `participant` upserts and `participant-left` departures. Each authorized join gets a random connection ID and starts with empty markers. The server supplies the account ID and display name. The client groups the roster by account ID and keeps markers per connection. All server presence frames include the diagram ID. The roster includes `selfConnectionId` so a tab can suppress its own markers while showing its other tabs. The roster lists each account once.

A client `presence` frame replaces its own cursor and selection. It carries a nullable flow-coordinate cursor and separate node and edge ID lists bounded by the document limits and socket frame budget. The server rejects malformed frames and filters IDs against the authorized graph. The room prunes selections against the committed graph after a socket commit and on authorized join. The editor renders selection only on elements in its current graph. Clients coalesce input to one update per 100 ms; the server drops updates within 40 ms of the last admitted update and replaces queued consecutive samples with the newest admitted sample. Pointer exit, blur and inactivity clear the cursor. A 15-second WebSocket ping interval removes silent connections within approximately 30 seconds and rechecks joined sessions and membership. No presence frame participates in document reconciliation or persistence.

The server slice owns the shared wire types and API realtime files. The client slice owns realtime presence handling and the editor overlay. The overlay uses existing panel typography and passive cursor/selection markers over the viewport. The roster sits beside the editor status.

## Manual connection bend points

Snapshot documents and `edge.create` edges may include `bendPoints`: 1 to 32 ordered finite `{x, y}` diagram-coordinate pairs within -1,000,000 to 1,000,000. `edge.patch` accepts `changes.bendPoints` as a replacement list or `null` to clear the route; omitted fields are never modified, so label, color, arrowheads, endpoints and sides stay intact. The API validator, frame parser, confirmed reducer and revision parsers enforce identical bounds and reject empty, malformed, extra-key or excessive lists. Snapshots without `bendPoints` remain valid and unchanged. A local drag previews only in the editor and commits one route patch on release; a conflicting remote route update, deletion, deselection or lock discards the preview instead of overwriting the newer route.
