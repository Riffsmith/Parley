import { and, desc, eq, sql } from "drizzle-orm";
import type {
  DecisionRevisionReference,
  DiagramDecision,
} from "@parley/shared";
import { DiagramNotFoundError } from "../access/errors.ts";
import { findDiagramAccess } from "../access/resource-access.ts";
import type { Database } from "../db/client.ts";
import { diagramDecisions, diagramRevisions, users } from "../db/schema.ts";
import { withLockedDiagram } from "../diagrams/service.ts";
import { DecisionLimitError, DecisionRevisionNotFoundError } from "./errors.ts";
import { DECISION_MAX_DECISIONS_PER_DIAGRAM } from "./validation.ts";

// Decision notes are durable relational records scoped to one diagram. They
// never touch the diagram document, its version, revision snapshots, operation
// receipts or realtime delivery: creation runs inside the shared diagram write
// lock (the same boundary as HTTP saves, socket operations, comments and
// revisions) but commits only a decision row, leaving the graph byte-for-byte
// unchanged. The author comes from the authenticated session, the timestamp
// from the database, and the request carries only title, explanation and an
// optional revision id. The revision reference is metadata only: the JSONB
// snapshot document is never selected into a decision response.

type DecisionSummaryRow = {
  id: string;
  diagramId: string;
  title: string;
  explanation: string;
  createdBy: string;
  createdAt: Date;
  authorName: string;
  revisionId: string | null;
  revisionName: string | null;
  revisionVersion: number | null;
};

function toDecision(row: DecisionSummaryRow): DiagramDecision {
  // The composite FK ties a linked revision to the same diagram (deleting the
  // diagram cascades both rows). This metadata check is defensive: the
  // reference only appears when all joined columns came back.
  const revision: DecisionRevisionReference | null =
    row.revisionId !== null &&
    row.revisionName !== null &&
    row.revisionVersion !== null
      ? {
          id: row.revisionId,
          name: row.revisionName,
          sourceVersion: row.revisionVersion,
        }
      : null;
  return {
    id: row.id,
    diagramId: row.diagramId,
    title: row.title,
    explanation: row.explanation,
    author: { id: row.createdBy, displayName: row.authorName },
    revision,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Lists one diagram's decision notes, newest first (created_at descending,
 * then decision id as the tiebreaker, so the order is stable even for notes
 * created in the same instant). The revision join also requires the revision's
 * diagram to equal the decision's diagram, so a cross-diagram id can never
 * surface a reference. Metadata only: the JSONB snapshot is never selected.
 */
export async function listDiagramDecisions(
  database: Database,
  workspaceId: string,
  diagramId: string,
  userId: string,
): Promise<DiagramDecision[]> {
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
      id: diagramDecisions.id,
      diagramId: diagramDecisions.diagramId,
      title: diagramDecisions.title,
      explanation: diagramDecisions.explanation,
      createdBy: diagramDecisions.createdBy,
      createdAt: diagramDecisions.createdAt,
      authorName: users.displayName,
      revisionId: diagramDecisions.revisionId,
      revisionName: diagramRevisions.name,
      revisionVersion: diagramRevisions.version,
    })
    .from(diagramDecisions)
    .innerJoin(users, eq(users.id, diagramDecisions.createdBy))
    .leftJoin(
      diagramRevisions,
      and(
        eq(diagramRevisions.id, diagramDecisions.revisionId),
        eq(diagramRevisions.diagramId, diagramDecisions.diagramId),
      ),
    )
    .where(eq(diagramDecisions.diagramId, diagramId))
    .orderBy(desc(diagramDecisions.createdAt), desc(diagramDecisions.id));
  return rows.map(toDecision);
}

/**
 * Records a decision note about the diagram. The optional revision link is
 * verified inside the diagram write lock against the exact route diagram, so
 * an unknown id and another diagram's revision are the same non-disclosing
 * miss. Creation inserts the decision row only: the diagram document, its
 * version, revision snapshots and receipts are never updated.
 */
export async function createDiagramDecision(
  database: Database,
  context: { workspaceId: string; diagramId: string; authorId: string },
  input: {
    title: string;
    explanation: string;
    revisionId: string | null;
  },
): Promise<DiagramDecision> {
  const { workspaceId, diagramId, authorId } = context;
  return withLockedDiagram(
    database,
    diagramId,
    authorId,
    workspaceId,
    async (tx) => {
      // Addressing a revision by id never leaks another diagram's revisions:
      // the lookup requires the exact route diagram. The select pulls only
      // id/name/version metadata, never the snapshot document.
      let revision: DecisionRevisionReference | null = null;
      if (input.revisionId !== null) {
        const [linked] = await tx
          .select({
            id: diagramRevisions.id,
            name: diagramRevisions.name,
            version: diagramRevisions.version,
          })
          .from(diagramRevisions)
          .where(
            and(
              eq(diagramRevisions.id, input.revisionId),
              eq(diagramRevisions.diagramId, diagramId),
            ),
          );
        if (!linked) {
          throw new DecisionRevisionNotFoundError();
        }
        revision = {
          id: linked.id,
          name: linked.name,
          sourceVersion: linked.version,
        };
      }
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(diagramDecisions)
        .where(eq(diagramDecisions.diagramId, diagramId));
      if ((countRow?.count ?? 0) >= DECISION_MAX_DECISIONS_PER_DIAGRAM) {
        throw new DecisionLimitError(
          `This diagram has reached the maximum of ${DECISION_MAX_DECISIONS_PER_DIAGRAM} decisions.`,
        );
      }
      const [row] = await tx
        .insert(diagramDecisions)
        .values({
          diagramId,
          createdBy: authorId,
          title: input.title,
          explanation: input.explanation,
          revisionId: input.revisionId,
        })
        .returning();
      if (!row) {
        throw new Error("Decision insert returned no row");
      }
      const [author] = await tx
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, authorId));
      if (!author) {
        throw new Error("Decision author readback returned no row");
      }
      return toDecision({
        ...row,
        authorName: author.displayName,
        revisionName: revision?.name ?? null,
        revisionVersion: revision?.sourceVersion ?? null,
      });
    },
  );
}
