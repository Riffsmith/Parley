# diagram engine

Status: accepted  
Date: 2026-12-15

**Context and problem.** Canvas for structured diagrams.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** Custom drawing engine or React Flow.

**Chosen approach.** Use @xyflow/react with a small custom node palette.

**Reasoning.** Built-in handles and viewport fit the model.

**Consequences and trade-offs.** Own persistence and collaboration adapters.

**Reconsider when.** Verified blocker for mandatory editing.

**Related.** [Technical contract](../architecture/diagram-document.md).

**Shape stacking and hit testing.** Live nodes paint in document array order. React Flow selection elevation is disabled so clicking a shape preserves that order. A viewport portal renders selected shape outlines and resize controls. Its empty area passes pointer events through. Unfilled shape wrappers delegate pointer hits to the outline, label, and interactive handles so nodes under the empty area stay reachable. Fill and node ordering use the existing diagram document and revision snapshot.

**Bidirectional side handles.** Live drawing and read-only revision rendering use React Flow Loose mode with one source-typed handle on each side. React Flow starts the edge at the gesture origin and accepts either handle as the drop target. The adapter explicitly resolves the legacy Right-to-Left defaults and keeps the built-in Bézier for opposite-side edges. Same-side edges use the shared BaseEdge marker, label and hit-area rendering with a curve that turns beyond the bounds of the two endpoints. The curve uses endpoint geometry only.

**Manual connection bend points (post-MVP).** One unified `ParleyEdge` handles both the default and `same-side` React Flow edge types. Edges without bend points keep the previous `getBezierPath` and `sameSideEdgePath` output unchanged. With saved bend points, the route is a polyline in saved order with short horizontal lead-ins at each endpoint so the line and arrowheads meet the chosen left or right side from outside; labels sit at the path midpoint, and the BaseEdge hit area covers the actual path. Removing the last point restores the automatic curve. There is no obstacle avoidance, automatic routing, endpoint reconnection or top/bottom handle change. Routes are diagram-space optional `bendPoints` bounded to 32 validated finite points; `edge.patch` replaces or clears with `null` without touching other edge fields. Edit handles and one add control per segment (one on the curve before the first bend) render through React Flow's HTML label overlay only when `EdgeRouteContext` says editing is enabled and the edge is selected; read-only revision previews supply no context and show no handles. Insertion uses the segment's path-order index. A focused handle uses arrow keys to nudge (8 px, Shift 1 px) and Delete/Backspace or double-click to remove without triggering edge deletion; selection clicks never edit the route. Drag sessions live in the edge component, preview locally, and commit at most one `edge.patch` on release; Escape, pointercancel, lost capture, deselection, lock, edge deletion or a conflicting remote route discard the drag. The page rechecks the controller's current draft before enqueueing. Revision comparison reports `Bend points`. No new dependency or second write path was added.
