import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { CommentThread, DiagramDocument } from "@parley/shared";
import {
  anchorDisplayLabel,
  anchorInDocument,
  anchorKeyOf,
  anchorKindLabel,
  applyReply,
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
  sortThreads,
  threadsForAnchor,
  upsertThread,
  type CommentsSelection,
} from "./comments.ts";

const AUTHOR = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Ada Owner",
};
const DIAGRAM_ID = "33333333-3333-4333-8333-333333333333";

let threadCounter = 0;

function makeThread(overrides: Partial<CommentThread> = {}): CommentThread {
  threadCounter += 1;
  const id = `00000000-0000-4000-8000-${String(threadCounter).padStart(12, "0")}`;
  return {
    id,
    diagramId: DIAGRAM_ID,
    anchor: { kind: "node", id: "device-1", label: "Router" },
    anchorAvailable: true,
    author: AUTHOR,
    body: "Opening message.",
    resolvedAt: null,
    resolvedBy: null,
    createdAt: `2026-12-16T10:0${threadCounter % 10}:00.000Z`,
    replies: [],
    ...overrides,
  };
}

const document: DiagramDocument = {
  schemaVersion: 1,
  version: 4,
  nodes: [
    {
      id: "device-1",
      type: "router",
      position: { x: 10, y: 20 },
      label: "Router",
    },
    {
      id: "device-2",
      type: "server",
      position: { x: 30, y: 40 },
      label: "Backup server",
    },
  ],
  edges: [
    { id: "link-1", source: "device-1", target: "device-2", label: "Sync" },
    { id: "link-2", source: "device-2", target: "device-1" },
  ],
};

const nodeSelection: CommentsSelection = {
  kind: "node",
  element: { id: "device-1" },
};
const edgeSelection: CommentsSelection = {
  kind: "edge",
  element: { id: "link-1" },
};

describe("selection anchoring", () => {
  it("uses the selected node's stable id and kind", () => {
    expect(selectedAnchor(nodeSelection)).toEqual({
      kind: "node",
      id: "device-1",
    });
  });

  it("uses the selected edge's stable id and kind", () => {
    expect(selectedAnchor(edgeSelection)).toEqual({
      kind: "edge",
      id: "link-1",
    });
  });

  it("gives no anchor for empty or multiple selections", () => {
    expect(selectedAnchor({ kind: "none" })).toBeNull();
    expect(selectedAnchor({ kind: "multiple" })).toBeNull();
  });

  it("checks anchor existence against the confirmed document", () => {
    expect(anchorInDocument(document, { kind: "node", id: "device-1" })).toBe(
      true,
    );
    expect(anchorInDocument(document, { kind: "node", id: "gone" })).toBe(
      false,
    );
    expect(anchorInDocument(document, { kind: "edge", id: "link-2" })).toBe(
      true,
    );
    // An edge anchor cannot satisfy a node id or the other way round.
    expect(anchorInDocument(document, { kind: "node", id: "link-1" })).toBe(
      false,
    );
    expect(anchorInDocument(document, { kind: "edge", id: "device-1" })).toBe(
      false,
    );
  });

  it("reads the live confirmed label for the composer header", () => {
    expect(
      elementLabelInDocument(document, { kind: "node", id: "device-2" }),
    ).toBe("Backup server");
    expect(
      elementLabelInDocument(document, { kind: "edge", id: "link-1" }),
    ).toBe("Sync");
    expect(
      elementLabelInDocument(document, { kind: "edge", id: "link-2" }),
    ).toBe("");
    expect(
      elementLabelInDocument(document, { kind: "node", id: "gone" }),
    ).toBeNull();
  });

  it("round-trips anchor keys and rejects junk", () => {
    expect(anchorKeyOf({ kind: "edge", id: "link-1" })).toBe("edge:link-1");
    expect(parseAnchorKey("edge:link-1")).toEqual({
      kind: "edge",
      id: "link-1",
    });
    expect(parseAnchorKey("node:device-1")).toEqual({
      kind: "node",
      id: "device-1",
    });
    expect(parseAnchorKey("junk")).toBeNull();
    expect(parseAnchorKey("edge:")).toBeNull();
    expect(parseAnchorKey("nope:link-1")).toBeNull();
  });

  it("filters threads by the exact anchor", () => {
    const nodeThread = makeThread();
    const edgeThread = makeThread({
      anchor: { kind: "edge", id: "link-1", label: "Sync" },
    });
    const otherNodeThread = makeThread({
      anchor: { kind: "node", id: "device-2", label: "Backup server" },
    });
    const threads = [nodeThread, edgeThread, otherNodeThread];
    expect(threadsForAnchor(threads, { kind: "node", id: "device-1" })).toEqual(
      [nodeThread],
    );
    expect(threadsForAnchor(threads, { kind: "edge", id: "link-1" })).toEqual([
      edgeThread,
    ]);
    expect(threadsForAnchor(threads, { kind: "node", id: "gone" })).toEqual([]);
  });
});

describe("thread list operations", () => {
  it("sorts threads oldest first with the id tiebreak", () => {
    const a = makeThread({ createdAt: "2026-12-16T10:02:00.000Z" });
    const b = makeThread({ createdAt: "2026-12-16T10:01:00.000Z" });
    const c = makeThread({ createdAt: "2026-12-16T10:01:00.000Z" });
    const sorted = sortThreads([a, b, c]);
    // b and c share a timestamp, so their relative order is the id tiebreak.
    const tiedFirst = b.id.localeCompare(c.id) < 0 ? b : c;
    const tiedSecond = tiedFirst.id === b.id ? c : b;
    expect(sorted.map((thread) => thread.id)).toEqual([
      tiedFirst.id,
      tiedSecond.id,
      a.id,
    ]);
  });

  it("upserts without duplicating an existing thread", () => {
    const existing = makeThread();
    const updated = { ...existing, body: "Edited on the server." };
    const other = makeThread();
    const threads = upsertThread([existing, other], updated);
    expect(threads).toHaveLength(2);
    expect(findThread(threads, existing.id)).toEqual(updated);
    expect(findThread(threads, other.id)).toEqual(other);
  });

  it("appplies a confirmed reply to its own thread in order", () => {
    const thread = makeThread();
    const other = makeThread();
    const reply = {
      id: "55555555-5555-4555-8555-555555555555",
      threadId: thread.id,
      author: AUTHOR,
      body: "Reply body.",
      createdAt: "2026-12-16T11:00:00.000Z",
    };
    const threads = applyReply([thread, other], reply);
    expect(findThread(threads, thread.id)?.replies).toEqual([reply]);
    expect(findThread(threads, other.id)?.replies).toEqual([]);
  });
});

describe("request guard", () => {
  it("invalidates earlier tokens when a newer request starts", () => {
    const guard = createRequestGuard();
    const first = guard.next();
    expect(guard.isCurrent(first)).toBe(true);
    const second = guard.next();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
  });
});

describe("presentation helpers", () => {
  it("formats UTC timestamps", () => {
    expect(formatCommentTimestamp("2026-12-16T10:05:00.000Z")).toBe(
      "16 Dec 2026, 10:05 UTC",
    );
    expect(formatCommentTimestamp("not-a-date")).toBe("");
  });

  it("labels anchor kinds and last known labels", () => {
    expect(anchorKindLabel("node")).toBe("Node");
    expect(anchorKindLabel("edge")).toBe("Connection");
    expect(anchorDisplayLabel({ kind: "node", id: "n", label: "Router" })).toBe(
      "Router",
    );
    expect(anchorDisplayLabel({ kind: "edge", id: "e", label: "" })).toBe(
      "Unlabeled connection",
    );
    expect(anchorDisplayLabel({ kind: "node", id: "n", label: "" })).toBe(
      "Unlabeled element",
    );
  });

  it("describes reply counts", () => {
    expect(commentReplyCountLabel(makeThread())).toBe("No replies");
    expect(
      commentReplyCountLabel(
        makeThread({
          replies: [
            {
              id: "55555555-5555-4555-8555-555555555555",
              threadId: DIAGRAM_ID,
              author: AUTHOR,
              body: "r",
              createdAt: "2026-12-16T11:00:00.000Z",
            },
          ],
        }),
      ),
    ).toBe("1 reply");
  });

  it("maps list and submit errors without leaking resource state", () => {
    expect(
      commentsListErrorMessage({
        status: 404,
        code: "NOT_FOUND",
        message: "Diagram not found.",
      }),
    ).toBe("Discussions are unavailable for this diagram.");
    expect(
      commentsListErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
      }),
    ).toBe("This diagram link is invalid.");
    expect(
      commentSubmitErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: {
          anchorId: "Anchor the thread to an element in this diagram.",
        },
      }),
    ).toBe("Anchor the thread to an element in this diagram.");
    expect(
      commentSubmitErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: { body: "Enter a message." },
      }),
    ).toBe("Enter a message.");
    expect(
      commentSubmitErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: {
          anchorKind: "Anchor the thread to a node or an edge.",
        },
      }),
    ).toBe("Anchor the thread to a node or an edge.");
    expect(
      commentSubmitErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: {
          form: "This diagram has reached the maximum of 200 threads.",
        },
      }),
    ).toBe("This diagram has reached the maximum of 200 threads.");
    expect(
      commentSubmitErrorMessage({
        status: 404,
        code: "NOT_FOUND",
        message: "Thread not found.",
      }),
    ).toBe(
      "This discussion no longer exists. Refresh the panel to update the list.",
    );
  });
});

describe("comments reducer loading", () => {
  it("starts loading and stores the served list in server order", () => {
    let state = commentsReducer(initialCommentsState, { type: "loadStarted" });
    expect(state.loading).toBe(true);
    const newest = makeThread({ createdAt: "2026-12-16T11:00:00.000Z" });
    const oldest = makeThread({ createdAt: "2026-12-16T10:00:00.000Z" });
    state = commentsReducer(state, {
      type: "loadSucceeded",
      threads: [newest, oldest],
    });
    expect(state.loading).toBe(false);
    expect(state.threads?.map((thread) => thread.id)).toEqual([
      oldest.id,
      newest.id,
    ]);
  });

  it("keeps removed-anchor threads exactly as the server reported them", () => {
    const deleted = makeThread({
      anchor: { kind: "edge", id: "link-9", label: "Old link" },
      anchorAvailable: false,
    });
    const state = commentsReducer(initialCommentsState, {
      type: "loadSucceeded",
      threads: [deleted],
    });
    expect(state.threads).toEqual([deleted]);
  });

  it("does not restart the initial load while data exists", () => {
    const thread = makeThread();
    const loaded = commentsReducer(initialCommentsState, {
      type: "loadSucceeded",
      threads: [thread],
    });
    const state = commentsReducer(loaded, { type: "loadStarted" });
    expect(state).toBe(loaded);
  });

  it("shows a load error without data and a refresh error with data", () => {
    let state = commentsReducer(initialCommentsState, { type: "loadStarted" });
    const error = { status: 0, code: "NETWORK_ERROR", message: "offline" };
    state = commentsReducer(state, { type: "loadFailed", error });
    expect(state.loadError).toEqual(error);
    expect(state.threads).toBeNull();

    state = commentsReducer(state, {
      type: "loadSucceeded",
      threads: [makeThread()],
    });
    state = commentsReducer(state, { type: "refreshStarted" });
    expect(state.refreshing).toBe(true);
    state = commentsReducer(state, { type: "loadFailed", error });
    // A failed refresh keeps the served list and reports staleness instead.
    expect(state.refreshError).toEqual(error);
    expect(state.threads).not.toBeNull();
    expect(state.refreshing).toBe(false);
  });

  it("releases the refresh busy state when a refresh fails before any load", () => {
    // Regression: initial load fails, the user presses Refresh, that fails
    // too. The Refresh control must never stay disabled and spinning.
    const error = { status: 0, code: "NETWORK_ERROR", message: "offline" };
    let state = commentsReducer(initialCommentsState, { type: "loadStarted" });
    state = commentsReducer(state, { type: "loadFailed", error });
    state = commentsReducer(state, { type: "refreshStarted" });
    expect(state.refreshing).toBe(true);
    state = commentsReducer(state, { type: "loadFailed", error });
    expect(state.refreshing).toBe(false);
    expect(state.loading).toBe(false);
    expect(state.loadError).toEqual(error);
    expect(state.threads).toBeNull();
    // A later initial retry also resets any stale refresh state.
    state = commentsReducer(state, { type: "loadStarted" });
    expect(state.loading).toBe(true);
    expect(state.refreshing).toBe(false);
  });
});

describe("comments reducer views and drafts", () => {
  it("switches views and closes the open thread", () => {
    const thread = makeThread();
    let state = commentsReducer(initialCommentsState, {
      type: "loadSucceeded",
      threads: [thread],
    });
    state = commentsReducer(state, {
      type: "threadOpened",
      threadId: thread.id,
    });
    expect(state.openThreadId).toBe(thread.id);
    state = commentsReducer(state, { type: "viewChanged", view: "all" });
    expect(state.view).toBe("all");
    expect(state.openThreadId).toBeNull();
  });

  it("stores composer drafts per anchor and clears errors while typing", () => {
    let state = commentsReducer(initialCommentsState, {
      type: "threadDraftChanged",
      key: "node:device-1",
      body: "Why here?",
    });
    expect(state.threadDrafts["node:device-1"]).toEqual({
      body: "Why here?",
      error: null,
    });
    state = commentsReducer(state, {
      type: "threadDraftChanged",
      key: "node:device-2",
      body: "Other element",
    });
    // Each anchor keeps its own draft; neither is lost by editing the other.
    expect(state.threadDrafts["node:device-1"]?.body).toBe("Why here?");
    expect(state.threadDrafts["node:device-2"]?.body).toBe("Other element");
  });
});

describe("comments reducer posting", () => {
  const key = "node:device-1";

  function postingState() {
    // The composer exists only over a loaded list, so posts always start from
    // the loaded state in the real panel.
    const loaded = commentsReducer(initialCommentsState, {
      type: "loadSucceeded",
      threads: [
        makeThread({
          anchor: { kind: "node", id: "device-2", label: "Backup server" },
        }),
      ],
    });
    let state = commentsReducer(loaded, {
      type: "threadDraftChanged",
      key,
      body: "  Why here?  ",
    });
    state = commentsReducer(state, { type: "createStarted", key });
    return state;
  }

  it("marks the create pending and keeps the typed draft", () => {
    const state = postingState();
    expect(state.pendingCreates[key]).toBe(true);
    expect(state.threadDrafts[key]?.body).toBe("  Why here?  ");
  });

  it("ignores a duplicate submit for the same anchor", () => {
    const state = postingState();
    const afterDuplicate = commentsReducer(state, {
      type: "createStarted",
      key,
    });
    expect(afterDuplicate).toBe(state);
  });

  it("opens the confirmed thread and clears the draft on success", () => {
    const state = postingState();
    const thread = makeThread();
    const next = commentsReducer(state, {
      type: "createSucceeded",
      key,
      thread,
    });
    expect(next.pendingCreates[key]).toBeUndefined();
    expect(next.threadDrafts[key]).toBeUndefined();
    expect(next.openThreadId).toBe(thread.id);
    // The server response is the only confirmed change.
    expect(findThread(next.threads ?? [], thread.id)).toEqual(thread);
  });

  it("binds an in-flight post to its submitted anchor, not the selection", () => {
    // The create was started for device-1; the outcome must insert exactly
    // the thread the server returned for that anchor even though another
    // element may be selected by the time it arrives.
    const state = postingState();
    const thread = makeThread({
      anchor: { kind: "node", id: "device-1", label: "Router" },
    });
    const next = commentsReducer(state, {
      type: "createSucceeded",
      key,
      thread,
    });
    const stored = findThread(next.threads ?? [], thread.id);
    expect(stored?.anchor).toEqual({
      kind: "node",
      id: "device-1",
      label: "Router",
    });
    expect(next.threadDrafts["node:device-2"]).toBeUndefined();
  });

  it("keeps the draft and shows the failure for a retry", () => {
    const state = postingState();
    const next = commentsReducer(state, {
      type: "createFailed",
      key,
      message:
        "Unable to reach the server. Check that the API is running and try again.",
    });
    expect(next.pendingCreates[key]).toBeUndefined();
    expect(next.threadDrafts[key]).toEqual({
      body: "  Why here?  ",
      error:
        "Unable to reach the server. Check that the API is running and try again.",
    });
    // A failed submit changes nothing on the list.
    expect(next.threads).toBe(state.threads);
  });

  it("never inserts a thread into a cleared panel", () => {
    const cleared = commentsReducer(initialCommentsState, { type: "cleared" });
    const next = commentsReducer(cleared, {
      type: "createSucceeded",
      key: "node:device-1",
      thread: makeThread(),
    });
    expect(next.threads).toBeNull();
    expect(next.openThreadId).toBeNull();
    expect(next.pendingCreates).toEqual({});
  });

  it("does not steal the view from a thread the user opened meanwhile", () => {
    const openThread = makeThread({
      anchor: { kind: "node", id: "device-2", label: "Backup server" },
    });
    const loaded = commentsReducer(initialCommentsState, {
      type: "loadSucceeded",
      threads: [openThread],
    });
    const opened = commentsReducer(loaded, {
      type: "threadOpened",
      threadId: openThread.id,
    });
    const created = makeThread();
    const next = commentsReducer(opened, {
      type: "createSucceeded",
      key: "node:device-1",
      thread: created,
    });
    // The confirmed thread is inserted into the list, but the thread the user
    // opened while the post was in flight stays open.
    expect(findThread(next.threads ?? [], created.id)).toEqual(created);
    expect(next.openThreadId).toBe(openThread.id);
  });

  it("does not resurrect a draft for a removed anchor", () => {
    let state = postingState();
    state = commentsReducer(state, {
      type: "anchorsRemoved",
      keys: [key],
    });
    expect(state.threadDrafts[key]).toBeUndefined();
    const next = commentsReducer(state, {
      type: "createFailed",
      key,
      message: "Anchor the thread to an element in this diagram.",
    });
    expect(next.threadDrafts[key]).toBeUndefined();
    expect(next.pendingCreates[key]).toBeUndefined();
  });
});

describe("comments reducer replies and resolution", () => {
  const thread = makeThread();
  const loadedState = commentsReducer(initialCommentsState, {
    type: "loadSucceeded",
    threads: [thread],
  });

  function replyingState() {
    const drafted = commentsReducer(loadedState, {
      type: "replyDraftChanged",
      threadId: thread.id,
      body: "Policy traffic only.",
    });
    return commentsReducer(drafted, {
      type: "replyStarted",
      threadId: thread.id,
    });
  }

  it("marks the reply pending and ignores duplicate submits", () => {
    const state = replyingState();
    expect(state.pendingReplies[thread.id]).toBe(true);
    expect(
      commentsReducer(state, { type: "replyStarted", threadId: thread.id }),
    ).toBe(state);
  });

  it("appends the confirmed reply and clears the draft", () => {
    const reply = {
      id: "55555555-5555-4555-8555-555555555555",
      threadId: thread.id,
      author: AUTHOR,
      body: "Policy traffic only.",
      createdAt: "2026-12-16T11:00:00.000Z",
    };
    const next = commentsReducer(replyingState(), {
      type: "replySucceeded",
      reply,
    });
    expect(findThread(next.threads ?? [], thread.id)?.replies).toEqual([reply]);
    expect(next.replyDrafts[thread.id]).toBeUndefined();
    expect(next.pendingReplies[thread.id]).toBeUndefined();
  });

  it("keeps the reply draft on failure", () => {
    const next = commentsReducer(replyingState(), {
      type: "replyFailed",
      threadId: thread.id,
      message: "Messages must be at most 2000 characters.",
    });
    expect(next.replyDrafts[thread.id]).toEqual({
      body: "Policy traffic only.",
      error: "Messages must be at most 2000 characters.",
    });
  });

  it("replaces the thread with the resolved server response", () => {
    const started = commentsReducer(loadedState, {
      type: "resolveStarted",
      threadId: thread.id,
    });
    expect(started.pendingResolves[thread.id]).toBe(true);
    expect(
      commentsReducer(started, { type: "resolveStarted", threadId: thread.id }),
    ).toBe(started);
    const resolved = {
      ...thread,
      resolvedAt: "2026-12-16T12:00:00.000Z",
      resolvedBy: AUTHOR.id,
    };
    const next = commentsReducer(started, {
      type: "resolveSucceeded",
      thread: resolved,
    });
    expect(findThread(next.threads ?? [], thread.id)).toEqual(resolved);
    expect(next.pendingResolves[thread.id]).toBeUndefined();
  });

  it("records resolve failures against the thread", () => {
    const started = commentsReducer(loadedState, {
      type: "resolveStarted",
      threadId: thread.id,
    });
    const next = commentsReducer(started, {
      type: "resolveFailed",
      threadId: thread.id,
      message:
        "Unable to reach the server. Check that the API is running and try again.",
    });
    expect(next.pendingResolves[thread.id]).toBeUndefined();
    expect(next.resolveErrors[thread.id]).toBe(
      "Unable to reach the server. Check that the API is running and try again.",
    );
    // A later attempt clears the stale error.
    expect(
      commentsReducer(next, { type: "resolveStarted", threadId: thread.id })
        .resolveErrors[thread.id],
    ).toBeUndefined();
  });
});

describe("comments reducer removed anchors and clearing", () => {
  it("prunes drafts and pending creates for removed anchors but keeps threads", () => {
    const keptKey = "node:device-2";
    let state = commentsReducer(initialCommentsState, {
      type: "threadDraftChanged",
      key: "edge:link-1",
      body: "about to vanish",
    });
    state = commentsReducer(state, {
      type: "threadDraftChanged",
      key: keptKey,
      body: "stays",
    });
    state = commentsReducer(state, {
      type: "createStarted",
      key: "edge:link-1",
    });
    state = commentsReducer(state, {
      type: "anchorsRemoved",
      keys: ["edge:link-1"],
    });
    expect(state.threadDrafts["edge:link-1"]).toBeUndefined();
    expect(state.pendingCreates["edge:link-1"]).toBeUndefined();
    expect(state.threadDrafts[keptKey]?.body).toBe("stays");
  });

  it("ignores an empty removal", () => {
    const state = commentsReducer(initialCommentsState, {
      type: "threadDraftChanged",
      key: "node:device-1",
      body: "kept",
    });
    expect(commentsReducer(state, { type: "anchorsRemoved", keys: [] })).toBe(
      state,
    );
  });

  it("clears all panel data without exposing cached discussion", () => {
    const thread = makeThread();
    let state = commentsReducer(initialCommentsState, {
      type: "loadSucceeded",
      threads: [thread],
    });
    state = commentsReducer(state, {
      type: "threadDraftChanged",
      key: "node:device-1",
      body: "secret draft",
    });
    state = commentsReducer(state, { type: "cleared" });
    expect(state).toEqual(initialCommentsState);
    expect(state.threads).toBeNull();
    expect(state.threadDrafts).toEqual({});
  });
});

describe("Comments panel layout", () => {
  it("gives the initial load error the same top spacing as the loading state", () => {
    const panel = readFileSync(
      fileURLToPath(new URL("DiagramComments.tsx", import.meta.url)),
      "utf8",
    );
    expect(panel).toContain("Loading comments…");
    // Without this wrapper the initial error alert sits flush under the
    // panel heading while the loading text has top spacing (S11 polish).
    expect(panel).toMatch(
      /state\.loadError !== null \? \(\s*<div className="mt-2">\s*<FormAlert/,
    );
  });
});
