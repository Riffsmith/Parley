# workspace access

Status: accepted  
Date: 2026-12-15

**Context and problem.** Share within a team.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** Public links, ACLs or owner/member roles.

**Chosen approach.** Owners add existing registered users by normalized email. Members can edit. Links never grant access.

**Reasoning.** One membership check covers MVP resources.

**Consequences and trade-offs.** No guest workflows.

**Implementation notes (S2A).** `workspaces.owner_id` is the single ownership source; `workspace_memberships` always includes the owner row (created atomically with the workspace) and has a unique `(workspace_id, user_id)` constraint. Role is derived from `owner_id`. Owners and members can list/retrieve the workspace and its members and list/create/retrieve diagrams; only owners may add existing registered users by normalized email. Outsiders and nonexistent workspaces receive the same `404 NOT_FOUND`; ordinary-member owner-only attempts receive `403 FORBIDDEN`.

**Reconsider when.** Approved role expansion.

**Related.** [Technical contract](../architecture/database-model.md).
