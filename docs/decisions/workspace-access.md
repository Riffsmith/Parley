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

**Implementation notes (member removal).** `DELETE /api/workspaces/:id/members/:userId` is owner-only and deletes only the scoped regular-member membership row, keeping the account, sessions, workspace, diagrams, contributions with attribution and other-workspace memberships. The owner cannot be removed, including by a direct request. The transaction locks the workspace row `FOR UPDATE` then all workspace diagram rows `FOR UPDATE` in id order, so it serializes with workspace deletion, diagram creation and locked diagram writes whose membership re-check happens after acquiring the diagram lock. A failed transaction rolls back before any live socket is revoked. After commit, only the removed member's sockets in that workspace's rooms receive terminal `ACCESS_REVOKED`/`4403`; a removed member can be added again through the existing add flow. No ownership transfer, self-service leave or account deletion was added.

**Reconsider when.** Approved role expansion.

**Related.** [Technical contract](../architecture/database-model.md).
