import {
  commentLimits,
  type CommentAnchor,
  type CommentAnchorKind,
  type CommentAuthor,
  type CommentThread,
  type CommentThreadListResponse,
  type CommentThreadResponse,
  type CreateCommentThreadRequest,
  type CreateThreadReplyRequest,
  type ThreadReply,
  type ThreadReplyResponse,
} from "@parley/shared";
import { apiRequest, type ApiResult } from "./client.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

function parseTimestamp(value: unknown): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new Error("Invalid timestamp");
  }
  return value;
}

function parseAnchorKind(value: unknown): CommentAnchorKind {
  if (value !== "node" && value !== "edge") {
    throw new Error("Invalid comment anchor kind");
  }
  return value;
}

function parseCommentAuthor(value: unknown): CommentAuthor {
  if (!isRecord(value) || typeof value.displayName !== "string") {
    throw new Error("Invalid comment author");
  }
  return {
    id: parseUuid(value.id, "comment author id"),
    displayName: value.displayName,
  };
}

function parseCommentAnchor(value: unknown): CommentAnchor {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    value.id.length === 0 ||
    value.id.length > commentLimits.anchorIdMaxLength ||
    typeof value.label !== "string"
  ) {
    throw new Error("Invalid comment anchor");
  }
  return {
    kind: parseAnchorKind(value.kind),
    id: value.id,
    label: value.label,
  };
}

function parseCommentBody(value: unknown): string {
  if (typeof value !== "string" || value.length > commentLimits.bodyMaxLength) {
    throw new Error("Invalid comment body");
  }
  return value;
}

function parseThreadReply(
  value: unknown,
  expectedThreadId?: string,
): ThreadReply {
  if (!isRecord(value)) {
    throw new Error("Invalid thread reply");
  }
  const reply: ThreadReply = {
    id: parseUuid(value.id, "thread reply id"),
    threadId: parseUuid(value.threadId, "thread reply thread id"),
    author: parseCommentAuthor(value.author),
    body: parseCommentBody(value.body),
    createdAt: parseTimestamp(value.createdAt),
  };
  // A reply must describe the thread it was requested for; a mismatch is a
  // malformed response, never trusted data.
  if (expectedThreadId !== undefined && reply.threadId !== expectedThreadId) {
    throw new Error("Thread reply does not match the request");
  }
  return reply;
}

/**
 * Narrows a thread from unknown. When an expected diagram id is supplied, a
 * thread describing a different diagram is rejected so one diagram's response
 * can never enter another diagram's panel state.
 */
function parseCommentThread(
  value: unknown,
  expected?: { diagramId?: string; threadId?: string },
): CommentThread {
  if (
    !isRecord(value) ||
    typeof value.anchorAvailable !== "boolean" ||
    !Array.isArray(value.replies)
  ) {
    throw new Error("Invalid comment thread");
  }
  const id = parseUuid(value.id, "comment thread id");
  const thread: CommentThread = {
    id,
    diagramId: parseUuid(value.diagramId, "comment thread diagram id"),
    anchor: parseCommentAnchor(value.anchor),
    anchorAvailable: value.anchorAvailable,
    author: parseCommentAuthor(value.author),
    body: parseCommentBody(value.body),
    resolvedAt:
      value.resolvedAt === null ? null : parseTimestamp(value.resolvedAt),
    resolvedBy:
      value.resolvedBy === null || value.resolvedBy === undefined
        ? null
        : parseUuid(value.resolvedBy, "comment thread resolver id"),
    createdAt: parseTimestamp(value.createdAt),
    // Nested replies must reference the parsed thread itself.
    replies: value.replies.map((reply) => parseThreadReply(reply, id)),
  };
  if (expected?.threadId !== undefined && thread.id !== expected.threadId) {
    throw new Error("Comment thread does not match the request");
  }
  if (
    expected?.diagramId !== undefined &&
    thread.diagramId !== expected.diagramId
  ) {
    throw new Error("Comment thread does not match the request");
  }
  return thread;
}

function parseThreadListResponse(
  diagramId: string,
): (value: unknown) => CommentThreadListResponse {
  return (value: unknown): CommentThreadListResponse => {
    if (!isRecord(value) || !Array.isArray(value.threads)) {
      throw new Error("Invalid comment thread list response");
    }
    return {
      threads: value.threads.map((thread) =>
        parseCommentThread(thread, { diagramId }),
      ),
    };
  };
}

function threadsPath(workspaceId: string, diagramId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams/${encodeURIComponent(diagramId)}/threads`;
}

function threadPath(
  workspaceId: string,
  diagramId: string,
  threadId: string,
  action: "replies" | "resolve",
): string {
  return `${threadsPath(workspaceId, diagramId)}/${encodeURIComponent(threadId)}/${action}`;
}

export function listThreads(
  workspaceId: string,
  diagramId: string,
  signal?: AbortSignal,
): Promise<ApiResult<CommentThreadListResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<CommentThreadListResponse>(
    threadsPath(workspaceId, diagramId),
    init,
    parseThreadListResponse(diagramId),
    { expectedStatus: 200 },
  );
}

export function createThread(
  workspaceId: string,
  diagramId: string,
  input: CreateCommentThreadRequest,
  signal?: AbortSignal,
): Promise<ApiResult<CommentThreadResponse>> {
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      anchorKind: input.anchorKind,
      anchorId: input.anchorId,
      body: input.body,
    }),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<CommentThreadResponse>(
    threadsPath(workspaceId, diagramId),
    init,
    (value: unknown): CommentThreadResponse => {
      if (!isRecord(value)) {
        throw new Error("Invalid comment thread response");
      }
      const thread = parseCommentThread(value.thread, { diagramId });
      // The created thread must be the one the composer asked for: the server
      // echoes the requested anchor, and a different anchor would clear the
      // wrong draft.
      if (
        thread.anchor.kind !== input.anchorKind ||
        thread.anchor.id !== input.anchorId
      ) {
        throw new Error("Comment thread does not match the request");
      }
      return { thread };
    },
    { expectedStatus: 201 },
  );
}

export function createReply(
  workspaceId: string,
  diagramId: string,
  threadId: string,
  input: CreateThreadReplyRequest,
  signal?: AbortSignal,
): Promise<ApiResult<ThreadReplyResponse>> {
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ body: input.body }),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<ThreadReplyResponse>(
    threadPath(workspaceId, diagramId, threadId, "replies"),
    init,
    (value: unknown): ThreadReplyResponse => {
      if (!isRecord(value)) {
        throw new Error("Invalid thread reply response");
      }
      return {
        reply: parseThreadReply(value.reply, threadId),
      };
    },
    { expectedStatus: 201 },
  );
}

/**
 * Resolution is terminal and idempotent on the server and ignores the request
 * body; an empty JSON object keeps the enforced JSON content type.
 */
export function resolveThread(
  workspaceId: string,
  diagramId: string,
  threadId: string,
  signal?: AbortSignal,
): Promise<ApiResult<CommentThreadResponse>> {
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({}),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<CommentThreadResponse>(
    threadPath(workspaceId, diagramId, threadId, "resolve"),
    init,
    (value: unknown): CommentThreadResponse => {
      if (!isRecord(value)) {
        throw new Error("Invalid comment thread response");
      }
      return {
        thread: parseCommentThread(value.thread, { diagramId, threadId }),
      };
    },
    { expectedStatus: 200 },
  );
}
