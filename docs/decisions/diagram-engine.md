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
