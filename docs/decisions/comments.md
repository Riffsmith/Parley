# comments

Status: accepted  
Date: 2026-12-17

**Context and problem.** Members attach durable questions and answers to diagram nodes and edges, reply, resolve threads, and must still read the discussion after the anchored element is deleted.

**Requirements and constraints.** Meet the [COMM requirement](../product/requirements.md) and the approved S8A backend slice: no edit/delete, no mentions, notifications or realtime comment delivery; comment records stay separate from diagram JSONB, operation receipts and presence; workspace and diagram access on every route including thread-ID lookups; anchor validity checked against the current graph in coordination with the diagram write boundary.

**Options considered.** (a) Comments embedded in the diagram document; (b) threads with the opening message stored as the first reply row; (c) threads carrying their own body column with separate reply rows.

**Chosen approach.** Option (c): `diagram_threads` stores the opening body, creator, `anchor_kind`/`anchor_id`/`anchor_label` snapshot, and `resolved_at`/`resolved_by`; `diagram_thread_replies` stores replies. Every comment write runs inside the shared diagram write lock (`withLockedDiagram`), validating the anchor against the locked current graph. Resolution is terminal and idempotent; any workspace participant with diagram access may resolve any thread; no reopen route exists. Reads expose `anchorAvailable`, computed against the diagram's current committed graph.

**Reasoning.** Separate tables keep discussions out of the graph write path entirely (no version bump, receipt or broadcast) while still serializing anchor validation against graph deletes. A body column avoids modeling the opening message as a privileged reply and keeps the documented "threads reference creators, replies reference threads" plan. Snapshotting the label at creation preserves the last known label for deleted anchors without touching the graph mutation path.

**Consequences and trade-offs.** A thread's stored label can go stale if the element is renamed and later deleted (the live label is available for live anchors). If a future element reuses a deleted element's id, old threads report `anchorAvailable: true` again — anchors follow the diagram's stable-ID rules rather than tombstones. List results are bounded by caps (200 threads per diagram, 200 replies per thread, 2000-character bodies) instead of pagination; large discussions could exceed comfortable single responses, so pagination is future work if real use approaches the caps. Comment reads are HTTP-only; no realtime delivery.

**Reconsider when.** Authorized edit/delete, mentions, notifications or realtime comment delivery; pagination needs; anchor tombstoning for reused IDs.

**Related.** [Technical contract](../architecture/database-model.md), [API contract](../architecture/api-contracts.md).
