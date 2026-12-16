import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type {
  CommentAnchorKind,
  CommentThread,
  DiagramDocument,
  ThreadReply,
} from "@parley/shared";
import { DiagramNotFoundError } from "../access/errors.ts";
import { findDiagramAccess } from "../access/resource-access.ts";
import type { Database } from "../db/client.ts";
import { diagramThreadReplies, diagramThreads, users } from "../db/schema.ts";
import { withLockedDiagram, type Transaction } from "../diagrams/service.ts";
import {
  CommentAnchorNotFoundError,
  CommentLimitError,
  CommentNotFoundError,
} from "./errors.ts";
import {
  COMMENT_MAX_REPLIES_PER_THREAD,
  COMMENT_MAX_THREADS_PER_DIAGRAM,
} from "./validation.ts";

// Contextual comment threads are durable relational records scoped to one
// diagram. They never touch the diagram document, its version, operation
// receipts or realtime delivery: comment writes run inside the shared diagram
// write lock (so anchor validation and graph deletes serialize) but commit
// only comment rows, leaving the graph byte-for-byte unchanged.

type ThreadRow = typeof diagramThreads.$inferSelect;
type ReplyRow = typeof diagramThreadReplies.$inferSelect;

type ThreadWithAuthor = ThreadRow & { authorName: string };
type ReplyWithAuthor = ReplyRow & { authorName: string };

function findAnchor(
  document: DiagramDocument,
  kind: CommentAnchorKind,
  anchorId: string,
): { label: string } | null {
  if (kind === "node") {
    const node = document.nodes.find((entry) => entry.id === anchorId);
    return node ? { label: node.label } : null;
  }
  const edge = document.edges.find((entry) => entry.id === anchorId);
  return edge ? { label: edge.label ?? "" } : null;
}

function anchorAvailable(
  document: DiagramDocument,
  kind: CommentAnchorKind,
  anchorId: string,
): boolean {
  return findAnchor(document, kind, anchorId) !== null;
}

function toReply(row: ReplyWithAuthor): ThreadReply {
  return {
    id: row.id,
    threadId: row.threadId,
    author: { id: row.createdBy, displayName: row.authorName },
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

function toThread(
  row: ThreadWithAuthor,
  replies: ReplyWithAuthor[],
  document: DiagramDocument,
): CommentThread {
  const kind = row.anchorKind as CommentAnchorKind;
  return {
    id: row.id,
    diagramId: row.diagramId,
    anchor: { kind, id: row.anchorId, label: row.anchorLabel },
    anchorAvailable: anchorAvailable(document, kind, row.anchorId),
    author: { id: row.createdBy, displayName: row.authorName },
    body: row.body,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    resolvedBy: row.resolvedBy,
    createdAt: row.createdAt.toISOString(),
    replies: replies.map(toReply),
  };
}

const replyOrder = [
  asc(diagramThreadReplies.createdAt),
  asc(diagramThreadReplies.id),
];

/**
 * Reads one thread with its replies and authors inside an open transaction.
 * The caller supplies the diagram's current document so anchor availability
 * reflects the locked, committed state.
 */
async function loadThread(
  tx: Transaction,
  threadId: string,
  document: DiagramDocument,
): Promise<CommentThread> {
  const [threadRow] = await tx
    .select({ thread: diagramThreads, authorName: users.displayName })
    .from(diagramThreads)
    .innerJoin(users, eq(users.id, diagramThreads.createdBy))
    .where(eq(diagramThreads.id, threadId));
  if (!threadRow) {
    throw new Error("Comment thread readback returned no row");
  }
  const replyRows = await tx
    .select({ reply: diagramThreadReplies, authorName: users.displayName })
    .from(diagramThreadReplies)
    .innerJoin(users, eq(users.id, diagramThreadReplies.createdBy))
    .where(eq(diagramThreadReplies.threadId, threadId))
    .orderBy(...replyOrder);
  return toThread(
    { ...threadRow.thread, authorName: threadRow.authorName },
    replyRows.map((row) => ({ ...row.reply, authorName: row.authorName })),
    document,
  );
}

export async function listCommentThreads(
  database: Database,
  workspaceId: string,
  diagramId: string,
  userId: string,
): Promise<CommentThread[]> {
  const access = await findDiagramAccess(
    database,
    diagramId,
    userId,
    workspaceId,
  );
  if (!access) {
    throw new DiagramNotFoundError();
  }
  const document = access.diagram.document;
  const threadRows = await database
    .select({ thread: diagramThreads, authorName: users.displayName })
    .from(diagramThreads)
    .innerJoin(users, eq(users.id, diagramThreads.createdBy))
    .where(eq(diagramThreads.diagramId, diagramId))
    // Oldest first, thread id as the tiebreaker, so the panel order is
    // deterministic even for threads created in the same instant.
    .orderBy(asc(diagramThreads.createdAt), asc(diagramThreads.id));
  const threadIds = threadRows.map((row) => row.thread.id);
  const replyRows =
    threadIds.length === 0
      ? []
      : await database
          .select({
            reply: diagramThreadReplies,
            authorName: users.displayName,
          })
          .from(diagramThreadReplies)
          .innerJoin(users, eq(users.id, diagramThreadReplies.createdBy))
          .where(inArray(diagramThreadReplies.threadId, threadIds))
          .orderBy(...replyOrder);
  const repliesByThread = new Map<string, ReplyWithAuthor[]>();
  for (const row of replyRows) {
    const replies = repliesByThread.get(row.reply.threadId) ?? [];
    replies.push({ ...row.reply, authorName: row.authorName });
    repliesByThread.set(row.reply.threadId, replies);
  }
  return threadRows.map((row) =>
    toThread(
      { ...row.thread, authorName: row.authorName },
      repliesByThread.get(row.thread.id) ?? [],
      document,
    ),
  );
}

export async function createCommentThread(
  database: Database,
  context: { workspaceId: string; diagramId: string; authorId: string },
  input: { anchorKind: CommentAnchorKind; anchorId: string; body: string },
): Promise<CommentThread> {
  const { workspaceId, diagramId, authorId } = context;
  return withLockedDiagram(
    database,
    diagramId,
    authorId,
    workspaceId,
    async (tx, locked) => {
      // The anchor must exist in the locked, current graph. Holding the same
      // write lock as graph mutations means a competing node/edge delete
      // either commits before this check or waits behind this commit.
      const anchor = findAnchor(
        locked.document,
        input.anchorKind,
        input.anchorId,
      );
      if (!anchor) {
        throw new CommentAnchorNotFoundError();
      }
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(diagramThreads)
        .where(eq(diagramThreads.diagramId, diagramId));
      if ((countRow?.count ?? 0) >= COMMENT_MAX_THREADS_PER_DIAGRAM) {
        throw new CommentLimitError(
          `This diagram has reached the maximum of ${COMMENT_MAX_THREADS_PER_DIAGRAM} threads.`,
        );
      }
      const [row] = await tx
        .insert(diagramThreads)
        .values({
          diagramId,
          createdBy: authorId,
          anchorKind: input.anchorKind,
          anchorId: input.anchorId,
          // Snapshot the element's current label as the last known label.
          anchorLabel: anchor.label,
          body: input.body,
        })
        .returning({ id: diagramThreads.id });
      if (!row) {
        throw new Error("Comment thread insert returned no row");
      }
      return loadThread(tx, row.id, locked.document);
    },
  );
}

export async function createThreadReply(
  database: Database,
  context: {
    workspaceId: string;
    diagramId: string;
    threadId: string;
    authorId: string;
  },
  input: { body: string },
): Promise<ThreadReply> {
  const { workspaceId, diagramId, threadId, authorId } = context;
  return withLockedDiagram(
    database,
    diagramId,
    authorId,
    workspaceId,
    async (tx) => {
      // Addressing a thread by id never leaks another diagram's threads: the
      // lookup requires the exact route diagram, so a mismatched pair yields
      // the same sanitized not-found as an unknown id.
      const [thread] = await tx
        .select({ id: diagramThreads.id })
        .from(diagramThreads)
        .where(
          and(
            eq(diagramThreads.id, threadId),
            eq(diagramThreads.diagramId, diagramId),
          ),
        );
      if (!thread) {
        throw new CommentNotFoundError();
      }
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(diagramThreadReplies)
        .where(eq(diagramThreadReplies.threadId, threadId));
      if ((countRow?.count ?? 0) >= COMMENT_MAX_REPLIES_PER_THREAD) {
        throw new CommentLimitError(
          `This thread has reached the maximum of ${COMMENT_MAX_REPLIES_PER_THREAD} replies.`,
        );
      }
      const [row] = await tx
        .insert(diagramThreadReplies)
        .values({ threadId, createdBy: authorId, body: input.body })
        .returning();
      if (!row) {
        throw new Error("Thread reply insert returned no row");
      }
      const [author] = await tx
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, authorId));
      if (!author) {
        throw new Error("Reply author readback returned no row");
      }
      return toReply({ ...row, authorName: author.displayName });
    },
  );
}

export async function resolveCommentThread(
  database: Database,
  context: { workspaceId: string; diagramId: string; threadId: string },
  resolverId: string,
): Promise<CommentThread> {
  const { workspaceId, diagramId, threadId } = context;
  return withLockedDiagram(
    database,
    diagramId,
    resolverId,
    workspaceId,
    async (tx, locked) => {
      const [thread] = await tx
        .select()
        .from(diagramThreads)
        .where(
          and(
            eq(diagramThreads.id, threadId),
            eq(diagramThreads.diagramId, diagramId),
          ),
        );
      if (!thread) {
        throw new CommentNotFoundError();
      }
      if (thread.resolvedAt === null) {
        // Resolution is terminal (no reopen route exists) and idempotent: a
        // repeated resolve keeps the original resolver and timestamp.
        await tx
          .update(diagramThreads)
          .set({ resolvedAt: new Date(), resolvedBy: resolverId })
          .where(
            and(
              eq(diagramThreads.id, threadId),
              eq(diagramThreads.diagramId, diagramId),
            ),
          );
      }
      return loadThread(tx, threadId, locked.document);
    },
  );
}
