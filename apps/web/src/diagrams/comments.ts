import type {
  CommentAnchor,
  CommentThread,
  DiagramDocument,
  ThreadReply,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";

/**
 * Pure state and presentation rules for the diagram Comments panel (S8B).
 * The reducer owns every panel transition — loading, refresh, drafts, pending
 * submissions and resolution — so failed submissions keep their drafts and a
 * late response can never target a different anchor or diagram. The React
 * component only maps outcomes from the API onto these actions.
 */

export type CommentsAnchorKind = "node" | "edge";

export type CommentsAnchor = {
  kind: CommentsAnchorKind;
  id: string;
};

/**
 * Structural view of the canvas selection this panel needs. The editor passes
 * the shared `diagramSelection` result; only the element id and kind matter
 * for anchoring a discussion.
 */
export type CommentsSelection =
  | { kind: "node"; element: { id: string } }
  | { kind: "edge"; element: { id: string } }
  | { kind: "none" }
  | { kind: "multiple" };

export type CommentsView = "selected" | "all";

/** `kind:id` — drafts and pending creates are keyed per anchor element. */
export function anchorKeyOf(anchor: CommentsAnchor): string {
  return `${anchor.kind}:${anchor.id}`;
}

export function parseAnchorKey(key: string): CommentsAnchor | null {
  // Keys are "<kind>:<id>" with kind "node" or "edge", so the separator sits
  // at index 4 and anything else is not an anchor key.
  if (key.indexOf(":") !== 4) {
    return null;
  }
  const kind = key.slice(0, 4);
  const id = key.slice(5);
  if ((kind !== "node" && kind !== "edge") || id.length === 0) {
    return null;
  }
  return { kind, id };
}

/**
 * The anchor the panel may discuss for the current selection. With no or
 * multiple elements selected there is no anchor: the caller explains how to
 * start a thread instead of silently choosing one.
 */
export function selectedAnchor(
  selection: CommentsSelection,
): CommentsAnchor | null {
  if (selection.kind === "node" || selection.kind === "edge") {
    return { kind: selection.kind, id: selection.element.id };
  }
  return null;
}

/** Anchor existence is checked against the confirmed (committed) document. */
export function anchorInDocument(
  document: DiagramDocument,
  anchor: CommentsAnchor,
): boolean {
  if (anchor.kind === "node") {
    return document.nodes.some((node) => node.id === anchor.id);
  }
  return document.edges.some((edge) => edge.id === anchor.id);
}

/** The element's current label in the confirmed graph, or null when absent. */
export function elementLabelInDocument(
  document: DiagramDocument,
  anchor: CommentsAnchor,
): string | null {
  if (anchor.kind === "node") {
    return document.nodes.find((node) => node.id === anchor.id)?.label ?? null;
  }
  const edge = document.edges.find((item) => item.id === anchor.id);
  return edge ? (edge.label ?? "") : null;
}

export function threadsForAnchor(
  threads: readonly CommentThread[],
  anchor: CommentsAnchor,
): CommentThread[] {
  return threads.filter(
    (thread) =>
      thread.anchor.kind === anchor.kind && thread.anchor.id === anchor.id,
  );
}

function compareThreads(a: CommentThread, b: CommentThread): number {
  // Mirrors the documented server order: oldest first, thread id tiebreak.
  const byCreatedAt = a.createdAt.localeCompare(b.createdAt);
  return byCreatedAt !== 0 ? byCreatedAt : a.id.localeCompare(b.id);
}

export function sortThreads(
  threads: readonly CommentThread[],
): CommentThread[] {
  return [...threads].sort(compareThreads);
}

function compareReplies(a: ThreadReply, b: ThreadReply): number {
  const byCreatedAt = a.createdAt.localeCompare(b.createdAt);
  return byCreatedAt !== 0 ? byCreatedAt : a.id.localeCompare(b.id);
}

/** Inserts or replaces one thread, keeping the canonical server order. */
export function upsertThread(
  threads: readonly CommentThread[],
  thread: CommentThread,
): CommentThread[] {
  const rest = threads.filter((existing) => existing.id !== thread.id);
  const next = [...rest, thread];
  return next.sort(compareThreads);
}

export function findThread(
  threads: readonly CommentThread[],
  threadId: string,
): CommentThread | null {
  return threads.find((thread) => thread.id === threadId) ?? null;
}

/** Appends a confirmed reply in order; unknown threads are left untouched. */
export function applyReply(
  threads: readonly CommentThread[],
  reply: ThreadReply,
): CommentThread[] {
  return threads.map((thread) =>
    thread.id === reply.threadId
      ? {
          ...thread,
          replies: [...thread.replies, reply].sort(compareReplies),
        }
      : thread,
  );
}

/**
 * Request generations for list reads. A refresh started later invalidates the
 * earlier token, so an old response can never overwrite a newer list.
 */
export function createRequestGuard() {
  let generation = 0;
  return {
    next(): number {
      generation += 1;
      return generation;
    },
    isCurrent(token: number): boolean {
      return token === generation;
    },
  };
}

export type CommentsDraft = {
  body: string;
  error: string | null;
};

export type CommentsState = {
  /** Server-ordered threads; null until the first successful list read. */
  threads: CommentThread[] | null;
  loading: boolean;
  refreshing: boolean;
  loadError: ApiError | null;
  refreshError: ApiError | null;
  view: CommentsView;
  openThreadId: string | null;
  /** New-thread drafts keyed by anchor key; kept verbatim on failed submits. */
  threadDrafts: Record<string, CommentsDraft>;
  /** Reply drafts keyed by thread id; kept verbatim on failed submits. */
  replyDrafts: Record<string, CommentsDraft>;
  pendingCreates: Record<string, boolean>;
  pendingReplies: Record<string, boolean>;
  pendingResolves: Record<string, boolean>;
  resolveErrors: Record<string, string>;
};

export const initialCommentsState: CommentsState = {
  threads: null,
  loading: false,
  refreshing: false,
  loadError: null,
  refreshError: null,
  view: "selected",
  openThreadId: null,
  threadDrafts: {},
  replyDrafts: {},
  pendingCreates: {},
  pendingReplies: {},
  pendingResolves: {},
  resolveErrors: {},
};

export type CommentsAction =
  | { type: "loadStarted" }
  | { type: "refreshStarted" }
  | { type: "loadSucceeded"; threads: CommentThread[] }
  | { type: "loadFailed"; error: ApiError }
  | { type: "viewChanged"; view: CommentsView }
  | { type: "threadOpened"; threadId: string }
  | { type: "threadClosed" }
  | { type: "threadDraftChanged"; key: string; body: string }
  | { type: "replyDraftChanged"; threadId: string; body: string }
  | { type: "createStarted"; key: string }
  | { type: "createSucceeded"; key: string; thread: CommentThread }
  | { type: "createFailed"; key: string; message: string }
  | { type: "replyStarted"; threadId: string }
  | { type: "replySucceeded"; reply: ThreadReply }
  | { type: "replyFailed"; threadId: string; message: string }
  | { type: "resolveStarted"; threadId: string }
  | { type: "resolveSucceeded"; thread: CommentThread }
  | { type: "resolveFailed"; threadId: string; message: string }
  /**
   * Anchors that disappeared from the confirmed graph. Their composer drafts
   * and pending creates are dropped so the panel never keeps targeting a
   * removed element; stored threads survive unchanged.
   */
  | { type: "anchorsRemoved"; keys: readonly string[] }
  /** Drops all panel data (session expiry or access denial). */
  | { type: "cleared" };

function withDraft(
  drafts: Record<string, CommentsDraft>,
  key: string,
  patch: Partial<CommentsDraft>,
): Record<string, CommentsDraft> {
  const current = drafts[key] ?? { body: "", error: null };
  return { ...drafts, [key]: { ...current, ...patch } };
}

function omitKeys<T>(
  record: Record<string, T>,
  keys: readonly string[],
): Record<string, T> {
  const next: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!keys.includes(key)) {
      next[key] = value;
    }
  }
  return next;
}

export function commentsReducer(
  state: CommentsState,
  action: CommentsAction,
): CommentsState {
  switch (action.type) {
    case "loadStarted":
      // The initial read: no data yet, so nothing visible is lost. Any
      // in-flight refresh state is reset with it (its late response is
      // ignored by the request generation guard).
      if (state.threads !== null) {
        return state;
      }
      return {
        ...state,
        loading: true,
        refreshing: false,
        loadError: null,
      };
    case "refreshStarted":
      // A refresh keeps the current list visible while it runs.
      return { ...state, refreshing: true, refreshError: null };
    case "loadSucceeded":
      return {
        ...state,
        threads: sortThreads(action.threads),
        loading: false,
        refreshing: false,
        loadError: null,
        refreshError: null,
      };
    case "loadFailed":
      if (state.threads === null) {
        // No data yet: this reads as a load failure. Both busy flags clear so
        // the Refresh control can never stay disabled and spinning.
        return {
          ...state,
          loading: false,
          refreshing: false,
          loadError: action.error,
        };
      }
      // A failed refresh keeps the served list and reports staleness.
      return { ...state, refreshing: false, refreshError: action.error };
    case "viewChanged":
      return { ...state, view: action.view, openThreadId: null };
    case "threadOpened":
      return { ...state, openThreadId: action.threadId };
    case "threadClosed":
      return { ...state, openThreadId: null };
    case "threadDraftChanged":
      return {
        ...state,
        threadDrafts: withDraft(state.threadDrafts, action.key, {
          body: action.body,
          error: null,
        }),
      };
    case "replyDraftChanged":
      return {
        ...state,
        replyDrafts: withDraft(state.replyDrafts, action.threadId, {
          body: action.body,
          error: null,
        }),
      };
    case "createStarted":
      // Duplicate guard: a second submit for the same anchor is ignored while
      // one is already in flight.
      if (state.pendingCreates[action.key]) {
        return state;
      }
      return {
        ...state,
        pendingCreates: { ...state.pendingCreates, [action.key]: true },
        threadDrafts: withDraft(state.threadDrafts, action.key, {
          error: null,
        }),
      };
    case "createSucceeded": {
      // The confirmed thread is the discussion the composer was started for.
      // It opens only when the user has not opened another thread meanwhile;
      // the inserted list entry is the confirmation in that case. A cleared
      // panel (expired session) stays cleared and opens nothing.
      return {
        ...state,
        threads:
          state.threads === null
            ? null
            : upsertThread(state.threads, action.thread),
        threadDrafts: omitKeys(state.threadDrafts, [action.key]),
        pendingCreates: omitKeys(state.pendingCreates, [action.key]),
        openThreadId:
          state.threads === null
            ? null
            : (state.openThreadId ?? action.thread.id),
      };
    }
    case "createFailed":
      // The typed draft is kept for a deliberate retry; without a draft there
      // is no visible composer to report to (the anchor was removed).
      if (state.threadDrafts[action.key] === undefined) {
        return {
          ...state,
          pendingCreates: omitKeys(state.pendingCreates, [action.key]),
        };
      }
      return {
        ...state,
        pendingCreates: omitKeys(state.pendingCreates, [action.key]),
        threadDrafts: withDraft(state.threadDrafts, action.key, {
          error: action.message,
        }),
      };
    case "replyStarted":
      if (state.pendingReplies[action.threadId]) {
        return state;
      }
      return {
        ...state,
        pendingReplies: { ...state.pendingReplies, [action.threadId]: true },
        replyDrafts: withDraft(state.replyDrafts, action.threadId, {
          error: null,
        }),
      };
    case "replySucceeded":
      return {
        ...state,
        threads:
          state.threads === null
            ? null
            : applyReply(state.threads, action.reply),
        replyDrafts: omitKeys(state.replyDrafts, [action.reply.threadId]),
        pendingReplies: omitKeys(state.pendingReplies, [action.reply.threadId]),
      };
    case "replyFailed":
      return {
        ...state,
        pendingReplies: omitKeys(state.pendingReplies, [action.threadId]),
        replyDrafts: withDraft(state.replyDrafts, action.threadId, {
          error: action.message,
        }),
      };
    case "resolveStarted":
      if (state.pendingResolves[action.threadId]) {
        return state;
      }
      return {
        ...state,
        pendingResolves: {
          ...state.pendingResolves,
          [action.threadId]: true,
        },
        resolveErrors: omitKeys(state.resolveErrors, [action.threadId]),
      };
    case "resolveSucceeded":
      return {
        ...state,
        threads:
          state.threads === null
            ? null
            : upsertThread(state.threads, action.thread),
        pendingResolves: omitKeys(state.pendingResolves, [action.thread.id]),
        resolveErrors: omitKeys(state.resolveErrors, [action.thread.id]),
      };
    case "resolveFailed":
      return {
        ...state,
        pendingResolves: omitKeys(state.pendingResolves, [action.threadId]),
        resolveErrors: {
          ...state.resolveErrors,
          [action.threadId]: action.message,
        },
      };
    case "anchorsRemoved": {
      if (action.keys.length === 0) {
        return state;
      }
      return {
        ...state,
        threadDrafts: omitKeys(state.threadDrafts, action.keys),
        pendingCreates: omitKeys(state.pendingCreates, action.keys),
      };
    }
    case "cleared":
      // Nothing remains cached and nothing loads again until a new
      // authorized read starts.
      return initialCommentsState;
  }
}

/** Timestamps render as compact UTC text, matching the rest of the app. */
export function formatCommentTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const formatted = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(date);
  return `${formatted} UTC`;
}

export function anchorKindLabel(kind: CommentsAnchorKind): string {
  return kind === "node" ? "Node" : "Connection";
}

/** The last known label; unlabeled connections snapshot an empty label. */
export function anchorDisplayLabel(anchor: CommentAnchor): string {
  if (anchor.label !== "") {
    return anchor.label;
  }
  return anchor.kind === "edge" ? "Unlabeled connection" : "Unlabeled element";
}

export function commentReplyCountLabel(thread: CommentThread): string {
  const count = thread.replies.length;
  if (count === 0) {
    return "No replies";
  }
  return count === 1 ? "1 reply" : `${count} replies`;
}

/** Load/refresh failures keep the sanitized envelope without resource leaks. */
export function commentsListErrorMessage(error: ApiError): string {
  if (error.status === 404) {
    return "Discussions are unavailable for this diagram.";
  }
  if (error.status === 400) {
    return "This diagram link is invalid.";
  }
  return error.message;
}

/**
 * Submit failures surface the server field message when there is one, and
 * keep the sanitized envelope otherwise. 404 on a thread action means the
 * thread is gone or belongs to another diagram (identical by contract).
 */
export function commentSubmitErrorMessage(error: ApiError): string {
  const fields = error.fieldErrors ?? {};
  if (fields.anchorId) {
    return fields.anchorId;
  }
  if (fields.anchorKind) {
    return fields.anchorKind;
  }
  if (fields.body) {
    return fields.body;
  }
  if (fields.form) {
    return fields.form;
  }
  if (error.status === 404) {
    return "This discussion no longer exists. Refresh the panel to update the list.";
  }
  return error.message;
}
