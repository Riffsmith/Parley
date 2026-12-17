import { and, asc, eq, sql } from "drizzle-orm";
import type {
  DiagramDocument,
  DiagramRevisionDetail,
  DiagramRevisionSummary,
} from "@parley/shared";
import { DiagramNotFoundError } from "../access/errors.ts";
import { findDiagramAccess } from "../access/resource-access.ts";
import type { Database } from "../db/client.ts";
import { diagramRevisions, users } from "../db/schema.ts";
import { withLockedDiagram } from "../diagrams/service.ts";
import { RevisionLimitError, RevisionNotFoundError } from "./errors.ts";
import { REVISION_MAX_REVISIONS_PER_DIAGRAM } from "./validation.ts";

// Named diagram revisions are immutable snapshots of one diagram's committed
// document. Creation runs inside the shared diagram write lock (the same
// boundary as HTTP saves, socket operations and comment writes) and reads the
// document and its version from the single locked row, so a snapshot can never
// mix a document from one commit with a version from another. The author comes
// from the authenticated session, the timestamp from the database, and the
// request carries only the revision name — no graph or authored identity is
// accepted from the client. Revision rows are never updated afterwards, so
// later graph edits cannot mutate a stored snapshot.

type RevisionRow = typeof diagramRevisions.$inferSelect;

/**
 * The metadata columns every read needs. The list select intentionally omits
 * the JSONB document; only the detail read selects the full row.
 */
type RevisionSummaryRow = {
  id: string;
  diagramId: string;
  name: string;
  version: number;
  createdBy: string;
  createdAt: Date;
  authorName: string;
};

type RevisionWithAuthor = RevisionRow & { authorName: string };

function toRevisionSummary(row: RevisionSummaryRow): DiagramRevisionSummary {
  return {
    id: row.id,
    diagramId: row.diagramId,
    name: row.name,
    sourceVersion: row.version,
    author: { id: row.createdBy, displayName: row.authorName },
    createdAt: row.createdAt.toISOString(),
  };
}

function toRevisionDetail(row: RevisionWithAuthor): DiagramRevisionDetail {
  const document: DiagramDocument = row.document;
  return {
    ...toRevisionSummary(row),
    document,
  };
}

/**
 * Lists one diagram's revisions, oldest first (created_at ascending, then
 * revision id as the tiebreaker, so the order is stable even for revisions
 * created in the same instant). Metadata only: the JSONB snapshot is
 * intentionally not selected, so a list response never carries documents.
 */
export async function listDiagramRevisions(
  database: Database,
  workspaceId: string,
  diagramId: string,
  userId: string,
): Promise<DiagramRevisionSummary[]> {
  const access = await findDiagramAccess(
    database,
    diagramId,
    userId,
    workspaceId,
  );
  if (!access) {
    throw new DiagramNotFoundError();
  }
  const rows = await database
    .select({
      id: diagramRevisions.id,
      diagramId: diagramRevisions.diagramId,
      name: diagramRevisions.name,
      version: diagramRevisions.version,
      createdBy: diagramRevisions.createdBy,
      createdAt: diagramRevisions.createdAt,
      authorName: users.displayName,
    })
    .from(diagramRevisions)
    .innerJoin(users, eq(users.id, diagramRevisions.createdBy))
    .where(eq(diagramRevisions.diagramId, diagramId))
    .orderBy(asc(diagramRevisions.createdAt), asc(diagramRevisions.id));
  return rows.map(toRevisionSummary);
}

/**
 * Captures a named revision of the diagram's current committed document.
 * The approved revision contract has no client-supplied expected-version
 * field: the snapshot captures whatever committed document/version pair is
 * current when the diagram write lock is acquired. A graph edit that overlaps
 * a snapshot request therefore serializes before it (the snapshot includes
 * the edit) or after it (the snapshot predates the edit); either way the
 * stored document matches its recorded source version exactly.
 */
export async function createDiagramRevision(
  database: Database,
  context: { workspaceId: string; diagramId: string; authorId: string },
  input: { name: string },
): Promise<DiagramRevisionDetail> {
  const { workspaceId, diagramId, authorId } = context;
  return withLockedDiagram(
    database,
    diagramId,
    authorId,
    workspaceId,
    async (tx, locked) => {
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(diagramRevisions)
        .where(eq(diagramRevisions.diagramId, diagramId));
      if ((countRow?.count ?? 0) >= REVISION_MAX_REVISIONS_PER_DIAGRAM) {
        throw new RevisionLimitError(
          `This diagram has reached the maximum of ${REVISION_MAX_REVISIONS_PER_DIAGRAM} revisions.`,
        );
      }
      // document and version are two columns of the same locked row read:
      // capturing them in one INSERT is what keeps the pair atomic.
      const [row] = await tx
        .insert(diagramRevisions)
        .values({
          diagramId,
          createdBy: authorId,
          name: input.name,
          version: locked.version,
          document: locked.document,
        })
        .returning();
      if (!row) {
        throw new Error("Diagram revision insert returned no row");
      }
      const [author] = await tx
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, authorId));
      if (!author) {
        throw new Error("Revision author readback returned no row");
      }
      return toRevisionDetail({ ...row, authorName: author.displayName });
    },
  );
}

/**
 * Returns one revision with its full snapshot. The lookup requires the exact
 * route diagram, so another diagram's revision through a mismatched route is
 * the same non-disclosing miss as an unknown id.
 */
export async function getDiagramRevision(
  database: Database,
  workspaceId: string,
  diagramId: string,
  revisionId: string,
  userId: string,
): Promise<DiagramRevisionDetail> {
  const access = await findDiagramAccess(
    database,
    diagramId,
    userId,
    workspaceId,
  );
  if (!access) {
    throw new DiagramNotFoundError();
  }
  const [row] = await database
    .select({ revision: diagramRevisions, authorName: users.displayName })
    .from(diagramRevisions)
    .innerJoin(users, eq(users.id, diagramRevisions.createdBy))
    .where(
      and(
        eq(diagramRevisions.id, revisionId),
        eq(diagramRevisions.diagramId, diagramId),
      ),
    );
  if (!row) {
    throw new RevisionNotFoundError();
  }
  return toRevisionDetail({
    ...row.revision,
    authorName: row.authorName,
  });
}
