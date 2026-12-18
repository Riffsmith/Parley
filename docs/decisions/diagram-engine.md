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
