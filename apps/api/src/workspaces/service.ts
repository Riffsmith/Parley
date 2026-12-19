import { desc, eq } from "drizzle-orm";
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
import { users, workspaceMemberships, workspaces } from "../db/schema.ts";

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
