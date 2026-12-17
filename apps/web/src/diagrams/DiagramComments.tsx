import { useEffect, useReducer, useRef, useState, type Ref } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import {
  commentLimits,
  type CommentThread,
  type CommentThreadListResponse,
  type DiagramDocument,
} from "@parley/shared";
import type { ApiResult } from "../api/client.ts";
import {
  createReply as createReplyRequest,
  createThread as createThreadRequest,
  listThreads as listThreadsRequest,
  resolveThread as resolveThreadRequest,
} from "../api/comments.ts";
import {
  anchorDisplayLabel,
  anchorInDocument,
  anchorKeyOf,
  anchorKindLabel,
  commentReplyCountLabel,
  commentSubmitErrorMessage,
  commentsListErrorMessage,
  commentsReducer,
  createRequestGuard,
  elementLabelInDocument,
  findThread,
  formatCommentTimestamp,
  initialCommentsState,
  parseAnchorKey,
  selectedAnchor,
  threadsForAnchor,
  type CommentsAnchor,
  type CommentsSelection,
  type CommentsState,
  type CommentsView,
} from "./comments.ts";
import { keepDeletionInInspector } from "./properties.ts";
import { FormAlert } from "../components/FormAlert.tsx";
import { Spinner } from "../components/Spinner.tsx";
import { isRetryableError } from "../workspaces/presentation.ts";

/**
 * The diagram Comments panel (S8B): a compact inspector view discussing the
 * selected node or connection through the S8A comment routes. Requests and
 * drafts stay scoped to this diagram and signed-in account; confirmed changes
 * come only from server responses, with an explicit Refresh for the other
 * participant's updates. There is no realtime delivery or background polling.
 */
export function DiagramComments({
  workspaceId,
  diagramId,
  userId,
  selection,
  confirmedDocument,
  onSessionExpired,
}: {
  workspaceId: string;
  diagramId: string;
  userId: string;
  selection: CommentsSelection;
  confirmedDocument: DiagramDocument | null;
  onSessionExpired: (expectedUserId: string) => void;
}) {
  const [state, dispatch] = useReducer(commentsReducer, initialCommentsState);
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const guardRef = useRef(createRequestGuard());
  const mountedRef = useRef(true);
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);
  const threadHeadingRef = useRef<HTMLHeadingElement>(null);
  const previousThreadIdRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const token = guardRef.current.next();
    dispatch({ type: "loadStarted" });
    void listThreadsRequest(workspaceId, diagramId, controller.signal).then(
      (result) => {
        if (!mountedRef.current || !guardRef.current.isCurrent(token)) {
          return;
        }
        applyListResult(result);
      },
    );
    return () => {
      controller.abort();
    };
    // One list read per diagram/account mount plus explicit retries; every
    // outcome is applied only while this mount and generation are current.
  }, [workspaceId, diagramId, userId, reloadGeneration, onSessionExpired]);

  /** Routes a failed request's 401 through the shared expiry path. */
  function expireOnUnauthorized(result: ApiResult<unknown>): boolean {
    if (!result.ok && result.error.status === 401) {
      // Expired sessions clear the cached discussion and route through the
      // shared expiry path; nothing is exposed after access is denied.
      dispatch({ type: "cleared" });
      onSessionExpired(userId);
      return true;
    }
    return false;
  }

  function applyListResult(result: ApiResult<CommentThreadListResponse>): void {
    if (!result.ok) {
      if (expireOnUnauthorized(result)) {
        return;
      }
      dispatch({ type: "loadFailed", error: result.error });
      return;
    }
    dispatch({ type: "loadSucceeded", threads: result.data.threads });
  }

  function refresh(): void {
    const token = guardRef.current.next();
    dispatch({ type: "refreshStarted" });
    void listThreadsRequest(workspaceId, diagramId).then((result) => {
      if (!mountedRef.current || !guardRef.current.isCurrent(token)) {
        return;
      }
      applyListResult(result);
    });
  }

  // Anchors that disappear from the confirmed graph lose their composer
  // drafts and pending creates so the panel never keeps targeting a removed
  // element. Stored threads are untouched by this pruning.
  useEffect(() => {
    if (!confirmedDocument) {
      return;
    }
    const keys = [
      ...Object.keys(state.threadDrafts),
      ...Object.keys(state.pendingCreates),
    ];
    const removed = [
      ...new Set(
        keys.filter((key) => {
          const parsed = parseAnchorKey(key);
          return (
            parsed !== null && !anchorInDocument(confirmedDocument, parsed)
          );
        }),
      ),
    ];
    if (removed.length > 0) {
      dispatch({ type: "anchorsRemoved", keys: removed });
    }
  }, [confirmedDocument, state.threadDrafts, state.pendingCreates]);

  // Predictable focus: opening a thread moves focus to its heading; going
  // back returns focus to the panel heading.
  useEffect(() => {
    const previous = previousThreadIdRef.current;
    previousThreadIdRef.current = state.openThreadId;
    if (state.openThreadId === previous) {
      return;
    }
    if (state.openThreadId !== null) {
      threadHeadingRef.current?.focus();
    } else if (previous !== null) {
      panelHeadingRef.current?.focus();
    }
  }, [state.openThreadId]);

  const anchor = selectedAnchor(selection);
  const anchorSaved =
    anchor !== null &&
    confirmedDocument !== null &&
    anchorInDocument(confirmedDocument, anchor);
  const threads = state.threads;
  const selectedThreads =
    anchor !== null && threads !== null
      ? threadsForAnchor(threads, anchor)
      : [];
  const openThread =
    state.openThreadId !== null && threads !== null
      ? findThread(threads, state.openThreadId)
      : null;

  function submitNewThread(): void {
    if (anchor === null || !anchorSaved) {
      return;
    }
    const key = anchorKeyOf(anchor);
    const draft = state.threadDrafts[key];
    const body = draft?.body ?? "";
    if (body.trim().length === 0 || state.pendingCreates[key]) {
      return;
    }
    // The request and its outcome stay bound to this anchor even if the
    // canvas selection changes while the post is in flight.
    dispatch({ type: "createStarted", key });
    void createThreadRequest(workspaceId, diagramId, {
      anchorKind: anchor.kind,
      anchorId: anchor.id,
      body,
    }).then((result) => {
      if (!mountedRef.current || expireOnUnauthorized(result)) {
        return;
      }
      if (!result.ok) {
        dispatch({
          type: "createFailed",
          key,
          message: commentSubmitErrorMessage(result.error),
        });
        return;
      }
      dispatch({ type: "createSucceeded", key, thread: result.data.thread });
    });
  }

  function submitReply(threadId: string): void {
    const draft = state.replyDrafts[threadId];
    const body = draft?.body ?? "";
    if (body.trim().length === 0 || state.pendingReplies[threadId]) {
      return;
    }
    dispatch({ type: "replyStarted", threadId });
    void createReplyRequest(workspaceId, diagramId, threadId, { body }).then(
      (result) => {
        if (!mountedRef.current || expireOnUnauthorized(result)) {
          return;
        }
        if (!result.ok) {
          dispatch({
            type: "replyFailed",
            threadId,
            message: commentSubmitErrorMessage(result.error),
          });
          return;
        }
        dispatch({ type: "replySucceeded", reply: result.data.reply });
      },
    );
  }

  function resolve(threadId: string): void {
    if (state.pendingResolves[threadId]) {
      return;
    }
    dispatch({ type: "resolveStarted", threadId });
    void resolveThreadRequest(workspaceId, diagramId, threadId).then(
      (result) => {
        if (!mountedRef.current || expireOnUnauthorized(result)) {
          return;
        }
        if (!result.ok) {
          dispatch({
            type: "resolveFailed",
            threadId,
            message: commentSubmitErrorMessage(result.error),
          });
          return;
        }
        dispatch({ type: "resolveSucceeded", thread: result.data.thread });
      },
    );
  }

  let body;
  if (threads === null) {
    body =
      state.loadError !== null ? (
        <div className="mt-2">
          <FormAlert
            message={commentsListErrorMessage(state.loadError)}
            {...(isRetryableError(state.loadError)
              ? {
                  retryAction: () => setReloadGeneration((value) => value + 1),
                }
              : {})}
          />
        </div>
      ) : (
        <p
          role="status"
          aria-live="polite"
          className="mt-3 text-helper text-text-secondary"
        >
          Loading comments…
        </p>
      );
  } else {
    body = (
      <>
        {state.refreshError !== null ? (
          <p role="status" className="mb-2 text-helper text-warning">
            {commentsListErrorMessage(state.refreshError)}
          </p>
        ) : null}
        {openThread !== null ? (
          <OpenThread
            thread={openThread}
            view={state.view}
            state={state}
            headingRef={threadHeadingRef}
            onBack={() => dispatch({ type: "threadClosed" })}
            onResolve={resolve}
            onReplyChange={(value) =>
              dispatch({
                type: "replyDraftChanged",
                threadId: openThread.id,
                body: value,
              })
            }
            onReplySubmit={() => submitReply(openThread.id)}
          />
        ) : (
          <>
            <CommentScopeTabs
              view={state.view}
              onChange={(view) => dispatch({ type: "viewChanged", view })}
            />
            {state.view === "selected" ? (
              <SelectedElementView
                selection={selection}
                anchor={anchor}
                anchorSaved={anchorSaved}
                confirmedDocument={confirmedDocument}
                threads={selectedThreads}
                state={state}
                onOpen={(threadId) =>
                  dispatch({ type: "threadOpened", threadId })
                }
                onDraftChange={(value) => {
                  if (anchor !== null) {
                    dispatch({
                      type: "threadDraftChanged",
                      key: anchorKeyOf(anchor),
                      body: value,
                    });
                  }
                }}
                onSubmit={submitNewThread}
              />
            ) : (
              <AllThreadsView
                threads={threads}
                onOpen={(threadId) =>
                  dispatch({ type: "threadOpened", threadId })
                }
              />
            )}
          </>
        )}
      </>
    );
  }

  return (
    <aside
      aria-labelledby="diagram-comments-heading"
      onKeyDown={keepDeletionInInspector}
      className="flex min-h-0 max-h-[26rem] flex-col rounded-panel border border-border-subtle bg-surface-panel p-3 lg:max-h-none lg:flex-1"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="diagram-comments-heading"
          ref={panelHeadingRef}
          tabIndex={-1}
          className="text-body font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          Comments
        </h2>
        <button
          type="button"
          onClick={refresh}
          disabled={state.loading || state.refreshing}
          aria-label="Refresh comments"
          className="parley-icon-button"
        >
          <RefreshCw
            className={`h-4 w-4${state.refreshing ? " animate-spin" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto pr-0.5">{body}</div>
    </aside>
  );
}

function CommentScopeTabs({
  view,
  onChange,
}: {
  view: CommentsView;
  onChange: (view: CommentsView) => void;
}) {
  const tabs: { id: CommentsView; label: string }[] = [
    { id: "selected", label: "This element" },
    { id: "all", label: "All threads" },
  ];
  return (
    <div
      role="group"
      aria-label="Comment scope"
      className="inline-flex max-w-full rounded-control border border-border-subtle bg-surface-muted p-0.5"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-pressed={view === tab.id}
          onClick={() => onChange(tab.id)}
          className={`min-h-7 rounded-[4px] px-2 text-helper font-medium ${
            view === tab.id
              ? "bg-surface-panel text-text-primary"
              : "text-text-secondary hover:text-text-primary"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The selected-element view. With no or multiple elements selected it
 * explains how to start a thread instead of silently choosing an anchor.
 */
function SelectedElementView({
  selection,
  anchor,
  anchorSaved,
  confirmedDocument,
  threads,
  state,
  onOpen,
  onDraftChange,
  onSubmit,
}: {
  selection: CommentsSelection;
  anchor: CommentsAnchor | null;
  anchorSaved: boolean;
  confirmedDocument: DiagramDocument | null;
  threads: CommentThread[];
  state: CommentsState;
  onOpen: (threadId: string) => void;
  onDraftChange: (body: string) => void;
  onSubmit: () => void;
}) {
  if (anchor === null) {
    return (
      <p className="mt-2 text-helper text-text-secondary">
        {selection.kind === "multiple"
          ? "Multiple elements are selected. Select one node or connection to discuss it here."
          : "Select a node or connection on the canvas, then discuss it here."}
      </p>
    );
  }
  if (confirmedDocument === null) {
    // No confirmed graph yet (the socket has not delivered a snapshot), so
    // anchor existence cannot be verified honestly.
    return (
      <p className="mt-2 text-helper text-text-secondary">
        Comments are available once the live diagram connects.
      </p>
    );
  }
  if (!anchorSaved) {
    return (
      <p className="mt-2 text-helper text-text-secondary">
        This element is not saved on the server yet. You can start a discussion
        once the live diagram confirms it.
      </p>
    );
  }
  const key = anchorKeyOf(anchor);
  const draft = state.threadDrafts[key];
  // The composer header shows the element's live confirmed label; existing
  // threads keep their documented creation-time anchor label.
  const liveLabel = elementLabelInDocument(confirmedDocument, anchor) ?? "";
  return (
    <div className="mt-2">
      <p className="text-helper text-text-secondary">
        Discussing: {anchorKindLabel(anchor.kind)} ·{" "}
        {anchorDisplayLabel({
          kind: anchor.kind,
          id: anchor.id,
          label: liveLabel,
        })}
      </p>
      {threads.length === 0 ? (
        <p className="mt-3 text-helper text-text-secondary">
          No discussions on this element yet.
        </p>
      ) : (
        <ul className="mt-2 space-y-1">
          {threads.map((thread) => (
            <li key={thread.id}>
              <ThreadSummaryButton thread={thread} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 border-t border-border-subtle pt-2">
        <CommentComposer
          id="comment-new-thread-body"
          label="New discussion"
          placeholder="Ask a question or leave a note…"
          value={draft?.body ?? ""}
          pending={Boolean(state.pendingCreates[key])}
          error={draft?.error ?? null}
          onChange={onDraftChange}
          onSubmit={onSubmit}
          submitLabel="Start discussion"
        />
      </div>
    </div>
  );
}

function AllThreadsView({
  threads,
  onOpen,
}: {
  threads: CommentThread[];
  onOpen: (threadId: string) => void;
}) {
  if (threads.length === 0) {
    return (
      <p className="mt-2 text-helper text-text-secondary">
        No discussions in this diagram yet. Select an element to start the first
        one.
      </p>
    );
  }
  return (
    <ul className="mt-2 space-y-1">
      {threads.map((thread) => (
        <li key={thread.id}>
          <ThreadSummaryButton thread={thread} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}

function ThreadSummaryButton({
  thread,
  onOpen,
}: {
  thread: CommentThread;
  onOpen: (threadId: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(thread.id)}
      className="w-full rounded-control border border-border-subtle bg-surface-panel px-2 py-1.5 text-left hover:bg-surface-muted"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate text-helper font-medium text-text-primary">
          {anchorDisplayLabel(thread.anchor)}
        </span>
        {thread.anchorAvailable ? null : (
          <span className="shrink-0 rounded-control bg-warning-soft px-1 text-helper font-medium text-warning">
            deleted
          </span>
        )}
      </span>
      <span className="mt-0.5 block truncate text-helper text-text-secondary">
        {thread.author.displayName} ·{" "}
        <time dateTime={thread.createdAt}>
          {formatCommentTimestamp(thread.createdAt)}
        </time>
      </span>
      <span className="mt-0.5 flex items-center gap-1.5">
        {thread.resolvedAt !== null ? (
          <span className="rounded-control bg-success-soft px-1 text-helper font-medium text-success">
            Resolved
          </span>
        ) : null}
        <span className="text-helper text-text-secondary">
          {commentReplyCountLabel(thread)}
        </span>
      </span>
    </button>
  );
}

function OpenThread({
  thread,
  view,
  state,
  headingRef,
  onBack,
  onResolve,
  onReplyChange,
  onReplySubmit,
}: {
  thread: CommentThread;
  view: CommentsView;
  state: CommentsState;
  headingRef: Ref<HTMLHeadingElement>;
  onBack: () => void;
  onResolve: (threadId: string) => void;
  onReplyChange: (body: string) => void;
  onReplySubmit: () => void;
}) {
  const draft = state.replyDrafts[thread.id] ?? { body: "", error: null };
  const resolveError = state.resolveErrors[thread.id] ?? null;
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={onBack}
        className="parley-link inline-flex items-center gap-1 text-helper"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{view === "all" ? "All threads" : "This element"}</span>
      </button>
      <div className="mt-2">
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="break-words text-body font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          {anchorDisplayLabel(thread.anchor)}
        </h3>
        <p className="mt-0.5 text-helper text-text-secondary">
          {anchorKindLabel(thread.anchor.kind)} · {thread.author.displayName} ·{" "}
          <time dateTime={thread.createdAt}>
            {formatCommentTimestamp(thread.createdAt)}
          </time>
        </p>
        {thread.anchorAvailable ? null : (
          <p className="mt-1 rounded-control bg-warning-soft px-2 py-1 text-helper text-warning">
            The original element was deleted. The discussion stays visible and
            open for replies.
          </p>
        )}
      </div>
      <div className="mt-2 flex items-start justify-between gap-2">
        {thread.resolvedAt === null ? (
          <>
            <button
              type="button"
              onClick={() => onResolve(thread.id)}
              disabled={state.pendingResolves[thread.id]}
              className="parley-button parley-button--secondary parley-button--auto h-8 px-2 text-helper"
            >
              Mark resolved
            </button>
            {resolveError !== null ? (
              <p className="min-w-0 text-helper text-danger">{resolveError}</p>
            ) : null}
          </>
        ) : (
          <span className="rounded-control bg-success-soft px-1.5 py-0.5 text-helper font-medium text-success">
            Resolved
          </span>
        )}
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-body text-text-primary">
        {thread.body}
      </p>
      {thread.replies.length > 0 ? (
        <ul className="mt-3 space-y-3 border-t border-border-subtle pt-3">
          {thread.replies.map((reply) => (
            <li key={reply.id}>
              <p className="text-helper text-text-secondary">
                {reply.author.displayName} ·{" "}
                <time dateTime={reply.createdAt}>
                  {formatCommentTimestamp(reply.createdAt)}
                </time>
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-body text-text-primary">
                {reply.body}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 border-t border-border-subtle pt-2">
        <CommentComposer
          id={`comment-reply-${thread.id}`}
          label="Reply"
          placeholder="Write a reply…"
          value={draft.body}
          pending={Boolean(state.pendingReplies[thread.id])}
          error={draft.error}
          onChange={onReplyChange}
          onSubmit={onReplySubmit}
          submitLabel="Reply"
        />
      </div>
    </div>
  );
}

function CommentComposer({
  id,
  label,
  placeholder,
  value,
  pending,
  error,
  onChange,
  onSubmit,
  submitLabel,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  pending: boolean;
  error: string | null;
  onChange: (body: string) => void;
  onSubmit: () => void;
  submitLabel: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="parley-label text-helper">
        {label}
      </label>
      <textarea
        id={id}
        className="parley-input mt-1 h-auto min-h-14 resize-y py-1.5"
        maxLength={commentLimits.bodyMaxLength}
        placeholder={placeholder}
        aria-invalid={error !== null ? true : undefined}
        aria-describedby={error !== null ? `${id}-error` : undefined}
        rows={2}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="text-helper text-text-secondary">
          {value.length} / {commentLimits.bodyMaxLength}
        </span>
        <button
          type="button"
          onClick={onSubmit}
          disabled={pending || value.trim().length === 0}
          className="parley-button parley-button--primary parley-button--auto h-8 px-3 text-helper"
        >
          {pending ? <Spinner /> : null}
          {submitLabel}
        </button>
      </div>
      {error !== null ? (
        <p id={`${id}-error`} className="mt-1 text-helper text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
