# deployment

Status: accepted  
Date: 2026-12-15

**Context and problem.** Repeatable delivery.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** Separate web origin or one origin.

**Chosen approach.** Use one HTTPS origin, one Fastify instance and PostgreSQL. Prefer Fastify serving built assets if practical. Keep Vite plus local API and PostgreSQL as demo fallback.

**Reasoning.** Simplifies cookies and room ownership.

**Consequences and trade-offs.** One backend is a capacity limit.

**Reconsider when.** Verified deployment constraint.

**Related.** [Technical contract](../architecture/system-overview.md).
