import { and, eq } from "drizzle-orm";
import type { WorkspaceRole } from "@parley/shared";
import type { Database } from "../db/client.ts";
import { diagrams, workspaceMemberships, workspaces } from "../db/schema.ts";

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type DiagramRow = typeof diagrams.$inferSelect;

export type WorkspaceAccess = {
  workspace: WorkspaceRow;
  role: WorkspaceRole;
};

export type DiagramAccess = {
  diagram: DiagramRow;
  workspace: WorkspaceRow;
  role: WorkspaceRole;
};

/**
 * Resolves workspace access for a user. Membership rows include the owner, so
 * a single join decides access; role is derived from the workspace's owner_id
 * rather than stored twice. A nonexistent workspace and a workspace the user
 * does not belong to are intentionally indistinguishable (null).
 */
export async function findWorkspaceAccess(
  database: Pick<Database, "select">,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceAccess | null> {
  const [row] = await database
    .select({
      workspace: workspaces,
      membershipId: workspaceMemberships.id,
    })
    .from(workspaceMemberships)
    .innerJoin(workspaces, eq(workspaceMemberships.workspaceId, workspaces.id))
    .where(
      and(
        eq(workspaces.id, workspaceId),
        eq(workspaceMemberships.userId, userId),
      ),
    )
    .limit(1);
  if (!row) {
    return null;
  }
  return {
    workspace: row.workspace,
    role: row.workspace.ownerId === userId ? "owner" : "member",
  };
}

/**
 * Resolves diagram access through membership in its actual parent workspace.
 * When expectedWorkspaceId is supplied, a diagram from another workspace is
 * rejected even if the user belongs to both workspaces. Reusable for later
 * diagram editing and collaboration routes.
 */
export async function findDiagramAccess(
  database: Pick<Database, "select">,
  diagramId: string,
  userId: string,
  expectedWorkspaceId?: string,
): Promise<DiagramAccess | null> {
  const conditions = [
    eq(diagrams.id, diagramId),
    eq(workspaceMemberships.userId, userId),
  ];
  if (expectedWorkspaceId !== undefined) {
    conditions.push(eq(diagrams.workspaceId, expectedWorkspaceId));
  }
  const [row] = await database
    .select({
      diagram: diagrams,
      workspace: workspaces,
    })
    .from(diagrams)
    .innerJoin(
      workspaceMemberships,
      eq(workspaceMemberships.workspaceId, diagrams.workspaceId),
    )
    .innerJoin(workspaces, eq(workspaces.id, diagrams.workspaceId))
    .where(and(...conditions))
    .limit(1);
  if (!row) {
    return null;
  }
  return {
    diagram: row.diagram,
    workspace: row.workspace,
    role: row.workspace.ownerId === userId ? "owner" : "member",
  };
}
