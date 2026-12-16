import { and, desc, eq } from "drizzle-orm";
import type {
  DiagramDetail,
  DiagramDocument,
  DiagramSummary,
} from "@parley/shared";
import {
  DiagramNotFoundError,
  WorkspaceNotFoundError,
} from "../access/errors.ts";
import {
  findDiagramAccess,
  findWorkspaceAccess,
} from "../access/resource-access.ts";
import type { Database } from "../db/client.ts";
import { diagrams } from "../db/schema.ts";
import {
  createEmptyDiagramDocument,
  INITIAL_DIAGRAM_VERSION,
} from "./document.ts";
import { DiagramVersionConflictError } from "./errors.ts";

type DiagramRow = typeof diagrams.$inferSelect;

const summaryColumns = {
  id: diagrams.id,
  workspaceId: diagrams.workspaceId,
  name: diagrams.name,
  createdBy: diagrams.createdBy,
  version: diagrams.version,
  createdAt: diagrams.createdAt,
  updatedAt: diagrams.updatedAt,
};

function toDiagramSummary(row: {
  id: string;
  workspaceId: string;
  name: string;
  createdBy: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}): DiagramSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    createdBy: row.createdBy,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDiagramDetail(row: DiagramRow): DiagramDetail {
  const document: DiagramDocument = row.document;
  return {
    ...toDiagramSummary(row),
    document,
  };
}

export async function listDiagrams(
  database: Database,
  workspaceId: string,
  userId: string,
): Promise<DiagramSummary[]> {
  const access = await findWorkspaceAccess(database, workspaceId, userId);
  if (!access) {
    throw new WorkspaceNotFoundError();
  }
  const rows = await database
    .select(summaryColumns)
    .from(diagrams)
    .where(eq(diagrams.workspaceId, workspaceId))
    .orderBy(desc(diagrams.createdAt));
  return rows.map(toDiagramSummary);
}

export async function createDiagram(
  database: Database,
  workspaceId: string,
  userId: string,
  input: { name: string },
): Promise<DiagramDetail> {
  const access = await findWorkspaceAccess(database, workspaceId, userId);
  if (!access) {
    throw new WorkspaceNotFoundError();
  }
  const [row] = await database
    .insert(diagrams)
    .values({
      workspaceId,
      name: input.name,
      createdBy: userId,
      document: createEmptyDiagramDocument(),
      version: INITIAL_DIAGRAM_VERSION,
    })
    .returning();
  if (!row) {
    throw new Error("Diagram insert returned no row");
  }
  return toDiagramDetail(row);
}

/**
 * Commits a full-document save. The document was authoritatively validated
 * before this call; `document.version` is the expected (last committed)
 * version the client loaded and is never trusted as the next version.
 *
 * Access is checked first through findDiagramAccess so outsiders, missing
 * diagrams and mismatched workspace/diagram pairs all raise the same
 * DiagramNotFoundError. Inside one transaction the row is then locked with
 * SELECT ... FOR UPDATE filtered by both diagram id and workspace id, which
 * re-checks the parent relationship, serializes concurrent saves and lets the
 * version comparison decide the winner before any write. This locked-write
 * path is the single authoritative mutation point later operation/socket
 * paths should reuse instead of writing to PostgreSQL directly.
 */
export async function saveDiagramDocument(
  database: Database,
  diagramId: string,
  userId: string,
  workspaceId: string,
  document: DiagramDocument,
): Promise<DiagramDetail> {
  const access = await findDiagramAccess(
    database,
    diagramId,
    userId,
    workspaceId,
  );
  if (!access) {
    throw new DiagramNotFoundError();
  }
  return database.transaction(async (tx) => {
    const [locked] = await tx
      .select({ version: diagrams.version })
      .from(diagrams)
      .where(
        and(eq(diagrams.id, diagramId), eq(diagrams.workspaceId, workspaceId)),
      )
      .for("update")
      .limit(1);
    if (!locked) {
      // The row disappeared or moved workspaces between access check and
      // lock; report it exactly like the pre-check to avoid disclosure.
      throw new DiagramNotFoundError();
    }
    if (locked.version !== document.version) {
      // A stale expected version never touches data; concurrent saves
      // serialize on the row lock and only the first one commits.
      throw new DiagramVersionConflictError();
    }
    const nextVersion = locked.version + 1;
    const nextDocument: DiagramDocument = { ...document, version: nextVersion };
    const [updated] = await tx
      .update(diagrams)
      .set({
        document: nextDocument,
        version: nextVersion,
        updatedAt: new Date(),
      })
      // Mirror the lock predicate (diagram id + workspace id) so the write is
      // self-describing and cannot touch a row that moved workspaces; the
      // primary-key id check is retained.
      .where(
        and(eq(diagrams.id, diagramId), eq(diagrams.workspaceId, workspaceId)),
      )
      .returning();
    if (!updated) {
      throw new Error("Diagram update returned no row");
    }
    return toDiagramDetail(updated);
  });
}

export async function getDiagramForUser(
  database: Database,
  diagramId: string,
  userId: string,
  expectedWorkspaceId?: string,
): Promise<DiagramDetail> {
  const access = await findDiagramAccess(
    database,
    diagramId,
    userId,
    expectedWorkspaceId,
  );
  if (!access) {
    throw new DiagramNotFoundError();
  }
  return toDiagramDetail(access.diagram);
}
