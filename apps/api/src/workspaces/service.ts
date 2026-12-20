import { and, asc, desc, eq } from "drizzle-orm";
import type {
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceSummary,
} from "@parley/shared";
import { findWorkspaceAccess } from "../access/resource-access.ts";
import {
  ForbiddenWorkspaceActionError,
  WorkspaceNotFoundError,
} from "../access/errors.ts";
import type { Database } from "../db/client.ts";
import {
  diagrams,
  users,
  workspaceMemberships,
  workspaces,
} from "../db/schema.ts";

export class UnknownMemberUserError extends Error {
  constructor() {
    super("No registered account found for this email");
    this.name = "UnknownMemberUserError";
  }
}

export class AlreadyMemberError extends Error {
  constructor() {
    super("User is already a member of this workspace");
    this.name = "AlreadyMemberError";
  }
}

export class CannotRemoveWorkspaceOwnerError extends Error {
  constructor() {
    super("The workspace owner cannot be removed");
    this.name = "CannotRemoveWorkspaceOwnerError";
  }
}

export class WorkspaceMemberNotFoundError extends Error {
  constructor() {
    super("Workspace member not found");
    this.name = "WorkspaceMemberNotFoundError";
  }
}

type WorkspaceRow = typeof workspaces.$inferSelect;

function hasPgErrorCode(error: unknown, code: string): boolean {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 4 && typeof current === "object" && current !== null;
    depth += 1
  ) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (candidate.code === code) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

function toWorkspaceSummary(
  row: WorkspaceRow,
  role: WorkspaceRole,
): WorkspaceSummary {
  return {
    id: row.id,
    name: row.name,
    ownerId: row.ownerId,
    role,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Creates the workspace and its owner membership in one transaction, so a
 * workspace can never exist without the owner membership row.
 */
export async function createWorkspace(
  database: Database,
  userId: string,
  input: { name: string },
): Promise<WorkspaceSummary> {
  const row = await database.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(workspaces)
      .values({ name: input.name, ownerId: userId })
      .returning();
    if (!inserted) {
      throw new Error("Workspace insert returned no row");
    }
    await tx
      .insert(workspaceMemberships)
      .values({ workspaceId: inserted.id, userId });
    return inserted;
  });
  return toWorkspaceSummary(row, "owner");
}

export async function listWorkspacesForUser(
  database: Database,
  userId: string,
): Promise<WorkspaceSummary[]> {
  const rows = await database
    .select({ workspace: workspaces })
    .from(workspaceMemberships)
    .innerJoin(workspaces, eq(workspaceMemberships.workspaceId, workspaces.id))
    .where(eq(workspaceMemberships.userId, userId))
    .orderBy(desc(workspaces.createdAt));
  return rows.map((row) =>
    toWorkspaceSummary(
      row.workspace,
      row.workspace.ownerId === userId ? "owner" : "member",
    ),
  );
}

export async function getWorkspaceForUser(
  database: Database,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceSummary> {
  const access = await findWorkspaceAccess(database, workspaceId, userId);
  if (!access) {
    throw new WorkspaceNotFoundError();
  }
  return toWorkspaceSummary(access.workspace, access.role);
}

export async function renameWorkspace(
  database: Database,
  workspaceId: string,
  actingUserId: string,
  input: { name: string },
): Promise<WorkspaceSummary> {
  const access = await findWorkspaceAccess(database, workspaceId, actingUserId);
  if (!access) {
    throw new WorkspaceNotFoundError();
  }
  if (access.role !== "owner") {
    throw new ForbiddenWorkspaceActionError();
  }
  if (access.workspace.name === input.name) {
    return toWorkspaceSummary(access.workspace, access.role);
  }
  const [updated] = await database
    .update(workspaces)
    .set({ name: input.name, updatedAt: new Date() })
    .where(eq(workspaces.id, workspaceId))
    .returning();
  if (!updated) {
    throw new WorkspaceNotFoundError();
  }
  return toWorkspaceSummary(updated, "owner");
}

/**
 * Owner-only permanent workspace deletion. The transaction locks the workspace
 * row first, the same row diagram creation share-locks and diagram edits do
 * not need; verified ON DELETE CASCADE foreign keys then remove the
 * workspace's memberships and every diagram with its receipts, threads,
 * replies, revisions and decisions. No user, session or other workspace row is
 * touched. Returns the deleted diagram ids so the caller can evict each live
 * room only after this transaction commits.
 */
export async function deleteWorkspace(
  database: Database,
  workspaceId: string,
  actingUserId: string,
): Promise<string[]> {
  return database.transaction(async (tx) => {
    // Lock the workspace row. A concurrent diagram creation takes FOR SHARE on
    // this same row, so it either commits before this delete (and its diagram
    // is cascaded away) or sees the workspace gone and fails cleanly. An edit
    // locks its diagram row; the cascade waits for that edit to commit and
    // removes its result with the workspace, or the edit wakes to find no
    // diagram row and fails without writing.
    const [locked] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .for("update");
    if (!locked) {
      throw new WorkspaceNotFoundError();
    }
    const access = await findWorkspaceAccess(tx, workspaceId, actingUserId);
    if (!access) {
      throw new WorkspaceNotFoundError();
    }
    if (access.role !== "owner") {
      throw new ForbiddenWorkspaceActionError();
    }
    const diagramRows = await tx
      .select({ id: diagrams.id })
      .from(diagrams)
      .where(eq(diagrams.workspaceId, workspaceId));
    await tx.delete(workspaces).where(eq(workspaces.id, workspaceId));
    return diagramRows.map((row) => row.id);
  });
}

/**
 * Owner-only removal of one regular member's workspace membership. Only the
 * membership row is deleted: the user account, sessions, workspace, diagrams
 * and all review records and attributions stay intact, and memberships in
 * other workspaces are untouched. Returns the workspace's diagram ids so the
 * caller can revoke that member's live sockets only after commit.
 *
 * Concurrency ordering: the transaction locks the workspace row FOR UPDATE
 * first, then every diagram row in id order FOR UPDATE. Workspace deletion
 * takes the same workspace lock before cascading diagrams; diagram creation
 * share-locks the workspace row; graph writes, comments, revisions and
 * decisions lock their diagram row and re-check membership after acquiring
 * it. An edit that holds the diagram lock first commits before this removal;
 * an edit that wakes after removal commits sees the deleted membership in its
 * locked re-check and is rejected. No diagram-to-workspace lock cycle exists.
 */
export async function removeWorkspaceMember(
  database: Database,
  workspaceId: string,
  actingUserId: string,
  targetUserId: string,
): Promise<string[]> {
  return database.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: workspaces.id, ownerId: workspaces.ownerId })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .for("update");
    if (!locked) {
      throw new WorkspaceNotFoundError();
    }
    const access = await findWorkspaceAccess(tx, workspaceId, actingUserId);
    if (!access) {
      throw new WorkspaceNotFoundError();
    }
    if (access.role !== "owner") {
      throw new ForbiddenWorkspaceActionError();
    }
    if (targetUserId === locked.ownerId) {
      throw new CannotRemoveWorkspaceOwnerError();
    }
    const diagramRows = await tx
      .select({ id: diagrams.id })
      .from(diagrams)
      .where(eq(diagrams.workspaceId, workspaceId))
      .orderBy(asc(diagrams.id))
      .for("update");
    const removed = await tx
      .delete(workspaceMemberships)
      .where(
        and(
          eq(workspaceMemberships.workspaceId, workspaceId),
          eq(workspaceMemberships.userId, targetUserId),
        ),
      )
      .returning({ userId: workspaceMemberships.userId });
    if (removed.length === 0) {
      throw new WorkspaceMemberNotFoundError();
    }
    return diagramRows.map((row) => row.id);
  });
}

export async function listWorkspaceMembers(
  database: Database,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceMember[]> {
  const access = await findWorkspaceAccess(database, workspaceId, userId);
  if (!access) {
    throw new WorkspaceNotFoundError();
  }
  const rows = await database
    .select({
      membership: workspaceMemberships,
      user: {
        id: users.id,
        email: users.email,
        displayName: users.displayName,
      },
    })
    .from(workspaceMemberships)
    .innerJoin(users, eq(workspaceMemberships.userId, users.id))
    .where(eq(workspaceMemberships.workspaceId, workspaceId))
    .orderBy(workspaceMemberships.createdAt);
  return rows.map((row) => ({
    userId: row.user.id,
    email: row.user.email,
    displayName: row.user.displayName,
    role: row.user.id === access.workspace.ownerId ? "owner" : "member",
    joinedAt: row.membership.createdAt.toISOString(),
  }));
}

/**
 * Owner-only membership addition. The database unique constraint on
 * (workspace_id, user_id) is the authority for duplicates, including
 * concurrent requests. Unknown emails and already-present users are reported
 * only to an authorised owner.
 */
export async function addWorkspaceMember(
  database: Database,
  workspaceId: string,
  actingUserId: string,
  input: { email: string },
): Promise<WorkspaceMember> {
  const access = await findWorkspaceAccess(database, workspaceId, actingUserId);
  if (!access) {
    throw new WorkspaceNotFoundError();
  }
  if (access.role !== "owner") {
    throw new ForbiddenWorkspaceActionError();
  }
  const [user] = await database
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
    })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);
  if (!user) {
    throw new UnknownMemberUserError();
  }
  if (user.id === access.workspace.ownerId) {
    throw new AlreadyMemberError();
  }
  try {
    const [membership] = await database
      .insert(workspaceMemberships)
      .values({ workspaceId, userId: user.id })
      .returning({ createdAt: workspaceMemberships.createdAt });
    if (!membership) {
      throw new Error("Membership insert returned no row");
    }
    return {
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      role: "member",
      joinedAt: membership.createdAt.toISOString(),
    };
  } catch (error) {
    if (hasPgErrorCode(error, "23505")) {
      throw new AlreadyMemberError();
    }
    throw error;
  }
}
