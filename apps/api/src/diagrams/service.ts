import { isDeepStrictEqual } from "node:util";
import { and, desc, eq } from "drizzle-orm";
import type {
  DiagramDetail,
  DiagramDocument,
  DiagramSummary,
  DiagramOperationOutcome,
} from "@parley/shared";
import {
  DiagramNotFoundError,
  ForbiddenWorkspaceActionError,
  WorkspaceNotFoundError,
} from "../access/errors.ts";
import {
  findDiagramAccess,
  findWorkspaceAccess,
} from "../access/resource-access.ts";
import type { Database } from "../db/client.ts";
import {
  diagramOperationReceipts,
  diagrams,
  workspaces,
} from "../db/schema.ts";
import {
  createEmptyDiagramDocument,
  INITIAL_DIAGRAM_VERSION,
} from "./document.ts";
import {
  DiagramOperationConflictError,
  DiagramVersionConflictError,
  InvalidDiagramMutationError,
} from "./errors.ts";
import { applyOperation } from "./operations.ts";
import {
  DIAGRAM_MAX_EXPECTED_VERSION,
  parseDiagramOperation,
  validateSaveDiagramInput,
} from "./validation.ts";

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
  const row = await database.transaction(async (tx) => {
    // Share-lock the workspace row so creation and workspace deletion take a
    // consistent lock on the same row. A concurrent delete commits first and
    // this select finds nothing (non-disclosing 404); a delete that arrives
    // later waits and then cascades the newly committed diagram away.
    const [workspace] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .for("share");
    if (!workspace) {
      throw new WorkspaceNotFoundError();
    }
    const access = await findWorkspaceAccess(tx, workspaceId, userId);
    if (!access) {
      throw new WorkspaceNotFoundError();
    }
    const [inserted] = await tx
      .insert(diagrams)
      .values({
        workspaceId,
        name: input.name,
        createdBy: userId,
        document: createEmptyDiagramDocument(),
        version: INITIAL_DIAGRAM_VERSION,
      })
      .returning();
    if (!inserted) {
      throw new Error("Diagram insert returned no row");
    }
    return inserted;
  });
  return toDiagramDetail(row);
}

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * The single diagram write boundary. Locks the diagram row and runs mutate
 * inside one transaction, re-checking workspace/diagram access after the lock
 * is held. HTTP save, committed socket operations and S8A comment writes all
 * share this lock, so a thread can never be created against a graph state
 * that a competing delete just changed.
 */
export async function withLockedDiagram<Result>(
  database: Database,
  diagramId: string,
  userId: string,
  workspaceId: string,
  mutate: (tx: Transaction, locked: DiagramRow) => Promise<Result>,
): Promise<Result> {
  if (!(await findDiagramAccess(database, diagramId, userId, workspaceId))) {
    throw new DiagramNotFoundError();
  }
  return database.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(diagrams)
      .where(
        and(eq(diagrams.id, diagramId), eq(diagrams.workspaceId, workspaceId)),
      )
      .for("update");
    // Membership can change while a writer is waiting on the diagram lock.
    if (
      !locked ||
      !(await findDiagramAccess(tx, diagramId, userId, workspaceId))
    ) {
      throw new DiagramNotFoundError();
    }
    return mutate(tx, locked);
  });
}

async function persistLockedDocument(
  tx: Transaction,
  locked: DiagramRow,
  candidate: DiagramDocument,
): Promise<DiagramDetail> {
  if (locked.version > DIAGRAM_MAX_EXPECTED_VERSION) {
    throw new DiagramOperationConflictError("version-exhausted");
  }
  const parsed = validateSaveDiagramInput({ document: candidate });
  if (!parsed.ok) throw new InvalidDiagramMutationError();

  const version = locked.version + 1;
  const [updated] = await tx
    .update(diagrams)
    .set({
      document: { ...parsed.value, version },
      version,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(diagrams.id, locked.id),
        eq(diagrams.workspaceId, locked.workspaceId),
      ),
    )
    .returning();
  if (!updated) throw new Error("Diagram update returned no row");
  return toDiagramDetail(updated);
}

export async function saveDiagramDocument(
  database: Database,
  diagramId: string,
  userId: string,
  workspaceId: string,
  document: DiagramDocument,
): Promise<DiagramDetail> {
  return withLockedDiagram(
    database,
    diagramId,
    userId,
    workspaceId,
    (tx, locked) => {
      if (locked.version !== document.version) {
        throw new DiagramVersionConflictError();
      }
      return persistLockedDocument(tx, locked, document);
    },
  );
}

export async function applyDiagramOperation(
  database: Database,
  context: { diagramId: string; actorId: string; workspaceId: string },
  input: unknown,
): Promise<DiagramOperationOutcome & { document: DiagramDocument | null }> {
  const { diagramId, actorId, workspaceId } = context;
  return withLockedDiagram(
    database,
    diagramId,
    actorId,
    workspaceId,
    async (tx, locked) => {
      const operation = parseDiagramOperation(input);
      const { opId } = operation;
      const [existing] = await tx
        .select({
          operation: diagramOperationReceipts.operation,
          version: diagramOperationReceipts.version,
        })
        .from(diagramOperationReceipts)
        .where(
          and(
            eq(diagramOperationReceipts.diagramId, diagramId),
            eq(diagramOperationReceipts.actorId, actorId),
            eq(diagramOperationReceipts.opId, opId),
          ),
        );
      if (existing) {
        if (!isDeepStrictEqual(existing.operation, operation)) {
          throw new DiagramOperationConflictError("op-id-reused");
        }
        return { receipt: existing, replayed: true, document: null };
      }

      const candidate = applyOperation(locked.document, operation);
      const { version, document } = await persistLockedDocument(
        tx,
        locked,
        candidate,
      );
      const receipt = { operation, version };
      await tx
        .insert(diagramOperationReceipts)
        .values({ diagramId, actorId, opId, ...receipt });
      return { receipt, replayed: false, document };
    },
  );
}

export async function renameDiagram(
  database: Database,
  diagramId: string,
  userId: string,
  workspaceId: string,
  input: { name: string },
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
  // Diagram metadata management is workspace-owner-only in this pass; the
  // repo defines no separate metadata manager role.
  if (access.role !== "owner") {
    throw new ForbiddenWorkspaceActionError();
  }
  return withLockedDiagram(
    database,
    diagramId,
    userId,
    workspaceId,
    async (tx, locked) => {
      if (locked.name === input.name) {
        return toDiagramDetail(locked);
      }
      const [updated] = await tx
        .update(diagrams)
        .set({ name: input.name, updatedAt: new Date() })
        .where(
          and(
            eq(diagrams.id, locked.id),
            eq(diagrams.workspaceId, locked.workspaceId),
          ),
        )
        .returning();
      if (!updated) {
        throw new Error("Diagram update returned no row");
      }
      return toDiagramDetail(updated);
    },
  );
}

export async function deleteDiagram(
  database: Database,
  diagramId: string,
  userId: string,
  workspaceId: string,
): Promise<void> {
  const access = await findDiagramAccess(
    database,
    diagramId,
    userId,
    workspaceId,
  );
  if (!access) {
    throw new DiagramNotFoundError();
  }
  // Diagram deletion is workspace-owner-only, matching diagram renaming.
  if (access.role !== "owner") {
    throw new ForbiddenWorkspaceActionError();
  }
  await withLockedDiagram(
    database,
    diagramId,
    userId,
    workspaceId,
    async (tx, locked) => {
      // Re-check the role under the same row lock as graph writes so a member
      // can never delete while another writer is active. The schema's verified
      // ON DELETE CASCADE foreign keys remove only this diagram's receipts,
      // threads/replies, revisions and decision notes; the workspace, members
      // and sibling diagrams are untouched.
      const lockedAccess = await findDiagramAccess(
        tx,
        diagramId,
        userId,
        workspaceId,
      );
      if (!lockedAccess) {
        throw new DiagramNotFoundError();
      }
      if (lockedAccess.role !== "owner") {
        throw new ForbiddenWorkspaceActionError();
      }
      await tx
        .delete(diagrams)
        .where(
          and(
            eq(diagrams.id, locked.id),
            eq(diagrams.workspaceId, locked.workspaceId),
          ),
        );
    },
  );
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
