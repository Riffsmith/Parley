import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type {
  DiagramDocument,
  DiagramRevisionDetail,
  DiagramRevisionSummary,
  RevisionAuthor,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import {
  createHistoryRequestGuard,
  historyCreateNameError,
  historyReducer,
  historyScopeKey,
  initialHistoryState,
  revisionSaveBlockedMessage,
  revisionSummaryOf,
  upsertRevisionSummary,
  type HistoryAction,
  type HistoryState,
} from "./history.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_USER_ID = "44444444-4444-4444-8444-444444444444";
const SCOPE = historyScopeKey(WORKSPACE_ID, DIAGRAM_ID, USER_ID);
const OTHER_SCOPE = historyScopeKey(WORKSPACE_ID, DIAGRAM_ID, OTHER_USER_ID);

const AUTHOR: RevisionAuthor = { id: USER_ID, displayName: "Ada Owner" };

const ERROR_404: ApiError = {
  status: 404,
  code: "NOT_FOUND",
  message: "Diagram not found.",
};
const ERROR_401: ApiError = {
  status: 401,
  code: "UNAUTHENTICATED",
  message: "Sign in to continue.",
};
const ERROR_500: ApiError = {
  status: 500,
  code: "INTERNAL_ERROR",
  message: "Something went wrong. Please try again.",
};

let revisionCounter = 0;

function makeDocument(
  version: number,
  options: {
    label?: string;
    x?: number;
    extraNode?: boolean;
    edgeLabel?: string;
  } = {},
): DiagramDocument {
  return {
    schemaVersion: 1,
    version,
    nodes: [
      {
        id: "node-1",
        type: "router",
        position: { x: options.x ?? 10, y: 20 },
        label: options.label ?? "Router",
      },
      {
        id: "node-2",
        type: "database",
        position: { x: 100, y: 80 },
        label: "Database",
      },
      ...(options.extraNode
        ? [
            {
              id: "node-3",
              type: "firewall" as const,
              position: { x: 200, y: 20 },
              label: "Firewall",
            },
          ]
        : []),
    ],
    edges: [
      {
        id: "edge-1",
        source: "node-1",
        target: "node-2",
        ...(options.edgeLabel !== undefined
          ? { label: options.edgeLabel }
          : {}),
      },
    ],
  };
}

function makeRevision(
  overrides: Partial<DiagramRevisionDetail> = {},
): DiagramRevisionDetail {
  revisionCounter += 1;
  const id = `00000000-0000-4000-8000-${String(revisionCounter).padStart(12, "0")}`;
  const sourceVersion = overrides.sourceVersion ?? revisionCounter;
  const document =
    overrides.document ??
    makeDocument(sourceVersion, { label: `Revision ${revisionCounter}` });
  const detail: DiagramRevisionDetail = {
    id,
    diagramId: DIAGRAM_ID,
    name: `Revision ${revisionCounter}`,
    sourceVersion,
    author: AUTHOR,
    createdAt: new Date(
      Date.UTC(2026, 11, 17, 10, 0, revisionCounter),
    ).toISOString(),
    document,
  };
  return { ...detail, ...overrides, document };
}

function makeSummary(revision: DiagramRevisionDetail): DiagramRevisionSummary {
  return revisionSummaryOf(revision);
}

function runActions(
  initial: HistoryState,
  actions: readonly HistoryAction[],
): HistoryState {
  return actions.reduce(historyReducer, initial);
}

describe("historyCreateNameError", () => {
  it("requires a trimmed name within the shared limits", () => {
    expect(historyCreateNameError("")).toBe("Enter a revision name.");
    expect(historyCreateNameError("   ")).toBe("Enter a revision name.");
    expect(historyCreateNameError("Before")).toBeNull();
    expect(historyCreateNameError(` ${"x".repeat(120)} `)).toBeNull();
    expect(historyCreateNameError("x".repeat(121))).toBe(
      "Revision names must be at most 120 characters.",
    );
  });
});

describe("revisionSaveBlockedMessage", () => {
  it("explains unconfirmed local edits and clears once settled", () => {
    expect(
      revisionSaveBlockedMessage({
        pendingOperations: 0,
        recoveryUnconfirmed: 0,
        propertyDraftDirty: false,
      }),
    ).toBeNull();
    expect(
      revisionSaveBlockedMessage({
        pendingOperations: 1,
        recoveryUnconfirmed: 0,
        propertyDraftDirty: false,
      }),
    ).toBe(
      "Wait for 1 local change to finish saving before saving a revision.",
    );
    expect(
      revisionSaveBlockedMessage({
        pendingOperations: 3,
        recoveryUnconfirmed: 0,
        propertyDraftDirty: false,
      }),
    ).toBe(
      "Wait for 3 local changes to finish saving before saving a revision.",
    );
    expect(
      revisionSaveBlockedMessage({
        pendingOperations: 0,
        recoveryUnconfirmed: 1,
        propertyDraftDirty: false,
      }),
    ).toBe("Dismiss the unconfirmed recovery notice before saving a revision.");
    expect(
      revisionSaveBlockedMessage({
        pendingOperations: 0,
        recoveryUnconfirmed: 0,
        propertyDraftDirty: true,
      }),
    ).toBe(
      "Save or discard the unsaved text in Properties before saving a revision.",
    );
    expect(
      revisionSaveBlockedMessage({
        pendingOperations: 2,
        recoveryUnconfirmed: 1,
        propertyDraftDirty: true,
      }),
    ).toBe(
      "Wait for 2 local changes to finish saving before saving a revision.",
    );
  });
});

describe("createHistoryRequestGuard", () => {
  it("invalidates older tokens and every pending request on demand", () => {
    const guard = createHistoryRequestGuard();
    const first = guard.next();
    expect(guard.isCurrent(first)).toBe(true);
    const second = guard.next();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
    guard.invalidate();
    expect(guard.isCurrent(second)).toBe(false);
  });
});

describe("historyReducer scope and list state", () => {
  it("starts empty and preserves exact server order", () => {
    const state = initialHistoryState(SCOPE);
    const first = makeRevision({ sourceVersion: 2 });
    const second = makeRevision({ sourceVersion: 3 });
    // Deliberately not sorted by createdAt: the reducer must keep the server's
    // served order rather than inventing one.
    const next = runActions(state, [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeSummary(second), makeSummary(first)],
      },
    ]);
    expect(next.listLoading).toBe(false);
    expect(next.revisions?.map((item) => item.id)).toEqual([
      second.id,
      first.id,
    ]);
  });

  it("ignores stale list responses after a newer request", () => {
    const state = initialHistoryState(SCOPE);
    const older = makeRevision({ sourceVersion: 2 });
    const newer = makeRevision({ sourceVersion: 3 });
    const next = runActions(state, [
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 1,
      },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeSummary(older)],
      },
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 2,
      },
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 3,
      },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 2,
        revisions: [makeSummary(newer)],
      },
    ]);
    expect(next.revisions?.map((item) => item.id)).toEqual([older.id]);
    expect(next.listRefreshing).toBe(true);
    const settled = historyReducer(next, {
      type: "listSucceeded",
      scopeKey: SCOPE,
      token: 3,
      revisions: [makeSummary(older), makeSummary(newer)],
    });
    expect(settled.revisions?.map((item) => item.id)).toEqual([
      older.id,
      newer.id,
    ]);
    expect(settled.listRefreshing).toBe(false);
  });

  it("keeps a served list when a refresh fails and reports initial failures", () => {
    const revision = makeRevision({ sourceVersion: 2 });
    const loaded = runActions(initialHistoryState(SCOPE), [
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 1,
      },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeSummary(revision)],
      },
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 2,
      },
      {
        type: "listFailed",
        scopeKey: SCOPE,
        token: 2,
        error: ERROR_500,
      },
    ]);
    expect(loaded.revisions).toHaveLength(1);
    expect(loaded.refreshError).toEqual(ERROR_500);
    expect(loaded.listError).toBeNull();
    expect(loaded.listRefreshing).toBe(false);

    const initialFailure = runActions(initialHistoryState(SCOPE), [
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 1,
      },
      {
        type: "listFailed",
        scopeKey: SCOPE,
        token: 1,
        error: ERROR_404,
      },
    ]);
    expect(initialFailure.revisions).toBeNull();
    expect(initialFailure.listLoading).toBe(false);
    expect(initialFailure.listError).toEqual(ERROR_404);
  });

  it("drops all panel data and ignores old-scope responses when scope changes", () => {
    const revision = makeRevision({ sourceVersion: 2 });
    const populated = runActions(initialHistoryState(SCOPE), [
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 1,
      },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeSummary(revision)],
      },
      {
        type: "nameChanged",
        scopeKey: SCOPE,
        name: "Before",
      },
    ]);
    const switched = historyReducer(populated, {
      type: "scopeChanged",
      scopeKey: OTHER_SCOPE,
    });
    expect(switched).toEqual(initialHistoryState(OTHER_SCOPE));

    const afterLate = runActions(switched, [
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeSummary(revision)],
      },
      {
        type: "createSucceeded",
        scopeKey: SCOPE,
        revision,
      },
      {
        type: "previewRequested",
        scopeKey: SCOPE,
        revisionId: revision.id,
        token: 1,
      },
      {
        type: "compareSucceeded",
        scopeKey: SCOPE,
        token: 1,
        before: revision,
        after: revision,
      },
    ]);
    expect(afterLate).toEqual(initialHistoryState(OTHER_SCOPE));
  });
});

describe("historyReducer capture state", () => {
  it("prevents duplicate submits, keeps the draft on failure and shows the returned version", () => {
    const state = initialHistoryState(SCOPE);
    const blank = historyReducer(state, {
      type: "createStarted",
      scopeKey: SCOPE,
    });
    expect(blank.createPending).toBe(false);

    const started = runActions(state, [
      {
        type: "nameChanged",
        scopeKey: SCOPE,
        name: "  Before  ",
      },
      { type: "createStarted", scopeKey: SCOPE },
      // Duplicate submit while pending is ignored.
      { type: "createStarted", scopeKey: SCOPE },
      // The input is locked to the in-flight request.
      { type: "nameChanged", scopeKey: SCOPE, name: "Changed" },
    ]);
    expect(started.createPending).toBe(true);
    expect(started.nameDraft).toBe("  Before  ");

    const failed = historyReducer(started, {
      type: "createFailed",
      scopeKey: SCOPE,
      message: "Revision names must be at most 120 characters.",
    });
    expect(failed.createPending).toBe(false);
    expect(failed.createError).toBe(
      "Revision names must be at most 120 characters.",
    );
    expect(failed.nameDraft).toBe("  Before  ");
    expect(failed.createdNotice).toBeNull();

    const retried = historyReducer(failed, {
      type: "createStarted",
      scopeKey: SCOPE,
    });
    expect(retried.createPending).toBe(true);
    expect(retried.nameDraft).toBe("  Before  ");
    expect(retried.createError).toBeNull();
    const created = makeRevision({
      name: "Before",
      sourceVersion: 7,
      document: makeDocument(7),
    });
    const succeeded = historyReducer(retried, {
      type: "createSucceeded",
      scopeKey: SCOPE,
      revision: created,
    });
    expect(succeeded.createPending).toBe(false);
    expect(succeeded.nameDraft).toBe("");
    expect(succeeded.createdNotice).toEqual({
      revisionId: created.id,
      name: "Before",
      sourceVersion: 7,
    });
    // The list never loaded, so do not present the new summary as the whole
    // history; show loading until the follow-up server list arrives.
    expect(succeeded.revisions).toBeNull();
    expect(succeeded.listLoading).toBe(true);
    expect(succeeded.listError).toBeNull();
    expect(succeeded.details[created.id]).toEqual(created);

    const listed = runActions(succeeded, [
      { type: "listRequested", scopeKey: SCOPE, token: 9 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 9,
        revisions: [makeSummary(created)],
      },
    ]);
    expect(listed.listLoading).toBe(false);
    expect(listed.revisions?.map((item) => item.id)).toEqual([created.id]);
  });

  it("replaces an initial list failure with loading on capture and accepts the full follow-up list", () => {
    const created = makeRevision({ name: "Recovered", sourceVersion: 3 });
    const failed = runActions(initialHistoryState(SCOPE), [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      { type: "listFailed", scopeKey: SCOPE, token: 1, error: ERROR_500 },
      { type: "nameChanged", scopeKey: SCOPE, name: "Recovered" },
      { type: "createStarted", scopeKey: SCOPE },
      {
        type: "createSucceeded",
        scopeKey: SCOPE,
        revision: created,
      },
    ]);
    expect(failed.revisions).toBeNull();
    expect(failed.listLoading).toBe(true);
    expect(failed.listError).toBeNull();
    expect(failed.createdNotice?.name).toBe("Recovered");

    const stale = historyReducer(failed, {
      type: "listFailed",
      scopeKey: SCOPE,
      token: 1,
      error: ERROR_500,
    });
    expect(stale.listLoading).toBe(true);

    const reloaded = runActions(failed, [
      { type: "listRequested", scopeKey: SCOPE, token: 2 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 2,
        revisions: [makeSummary(created)],
      },
    ]);
    expect(reloaded.listLoading).toBe(false);
    expect(reloaded.revisions?.map((item) => item.id)).toEqual([created.id]);
  });

  it("appends a confirmed capture and ignores a list response started before it", () => {
    const older = makeRevision({ sourceVersion: 2 });
    const created = makeRevision({ name: "After", sourceVersion: 4 });
    const loaded = runActions(initialHistoryState(SCOPE), [
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 1,
      },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeSummary(older)],
      },
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 2,
      },
      {
        type: "nameChanged",
        scopeKey: SCOPE,
        name: "After",
      },
      { type: "createStarted", scopeKey: SCOPE },
      {
        type: "createSucceeded",
        scopeKey: SCOPE,
        revision: created,
      },
    ]);
    expect(loaded.revisions?.map((item) => item.id)).toEqual([
      older.id,
      created.id,
    ]);
    expect(loaded.listRefreshing).toBe(false);
    const staleList = historyReducer(loaded, {
      type: "listSucceeded",
      scopeKey: SCOPE,
      token: 2,
      revisions: [makeSummary(older)],
    });
    expect(staleList.revisions?.map((item) => item.id)).toEqual([
      older.id,
      created.id,
    ]);
  });
});

describe("History save feedback wiring", () => {
  const source = readFileSync(
    new URL("DiagramHistory.tsx", import.meta.url),
    "utf8",
  );

  it("reserves both label widths in the same submit button and announces pending", () => {
    const submit = source.match(
      /<button\s+type="submit"[\s\S]*?<\/button>/,
    )?.[0];
    expect(submit).toContain("disabled={!canSaveRevision}");
    expect(submit).toContain('className="grid whitespace-nowrap"');
    expect(submit).toMatch(
      /col-start-1 row-start-1\$\{state.createPending \? " invisible" : ""\}[\s\S]*?Save revision/,
    );
    expect(submit).toMatch(
      /col-start-1 row-start-1\$\{state.createPending \? "" : " invisible"\}[\s\S]*?Saving…/,
    );
    expect(submit).not.toContain("Spinner");
    expect(source).toMatch(
      /<p role="status" className="sr-only">\s*\{state.createPending \? "Saving revision…" : ""\}/,
    );
  });

  it("guards the POST synchronously and displays only scoped server outcomes", () => {
    const submit = source.slice(
      source.indexOf("function submitRevision"),
      source.indexOf("function changeCompareSelection"),
    );
    expect(source).toMatch(/<form onSubmit=\{submitRevision\} noValidate>/);
    expect(submit).toMatch(
      /if \(!canSaveRevision \|\| createPendingRef.current\) \{\s*return;\s*\}\s*createPendingRef.current = true;[\s\S]*?type: "createStarted"[\s\S]*?void createRevision\(/,
    );
    expect(submit.match(/createRevision\(/g)).toHaveLength(1);
    expect(submit).toMatch(
      /!mountedRef.current \|\|\s*scopeRef.current !== scopeKey \|\|\s*!createGuardRef.current.isCurrent\(token\)[\s\S]*?type: "createSucceeded",\s*scopeKey,\s*revision: result.data.revision/,
    );
    expect(source).toContain("value={state.nameDraft}");
    expect(source).toMatch(
      /id="revision-name-error"\s+role="alert"[\s\S]*?\{state.createError\}/,
    );
    expect(source).toContain('Saved "{state.createdNotice.name}" at version');
    expect(source).toContain("{state.createdNotice.sourceVersion}");
  });
});

describe("historyReducer preview state", () => {
  it("loads and caches details, reports errors with retry state and ignores stale responses", () => {
    const first = makeRevision({ sourceVersion: 2 });
    const second = makeRevision({ sourceVersion: 3 });
    const requested = runActions(initialHistoryState(SCOPE), [
      {
        type: "previewRequested",
        scopeKey: SCOPE,
        revisionId: first.id,
        token: 1,
      },
    ]);
    expect(requested.preview).toEqual({
      revisionId: first.id,
      token: 1,
    });
    expect(requested.previewLoading).toBe(true);
    const loaded = historyReducer(requested, {
      type: "previewSucceeded",
      scopeKey: SCOPE,
      revisionId: first.id,
      token: 1,
      revision: first,
    });
    expect(loaded.previewLoading).toBe(false);
    expect(loaded.details[first.id]).toEqual(first);

    // Requesting a cached revision resolves immediately without a new fetch.
    const cached = historyReducer(loaded, {
      type: "previewRequested",
      scopeKey: SCOPE,
      revisionId: first.id,
      token: 2,
    });
    expect(cached.previewLoading).toBe(false);

    // A response for an older selection cannot overwrite the current one.
    const selectingSecond = historyReducer(cached, {
      type: "previewRequested",
      scopeKey: SCOPE,
      revisionId: second.id,
      token: 3,
    });
    const staleSuccess = historyReducer(selectingSecond, {
      type: "previewSucceeded",
      scopeKey: SCOPE,
      revisionId: first.id,
      token: 2,
      revision: first,
    });
    expect(staleSuccess.details[second.id]).toBeUndefined();
    expect(staleSuccess.previewLoading).toBe(true);
    const staleFailure = historyReducer(selectingSecond, {
      type: "previewFailed",
      scopeKey: SCOPE,
      revisionId: first.id,
      token: 2,
      error: ERROR_500,
    });
    expect(staleFailure.previewError).toBeNull();

    const failedSecond = historyReducer(selectingSecond, {
      type: "previewFailed",
      scopeKey: SCOPE,
      revisionId: second.id,
      token: 3,
      error: ERROR_404,
    });
    expect(failedSecond.previewLoading).toBe(false);
    expect(failedSecond.previewError).toEqual(ERROR_404);
    expect(failedSecond.preview).toEqual({
      revisionId: second.id,
      token: 3,
    });

    const retried = historyReducer(failedSecond, {
      type: "previewRequested",
      scopeKey: SCOPE,
      revisionId: second.id,
      token: 4,
    });
    expect(retried.previewError).toBeNull();
    expect(retried.previewLoading).toBe(true);
    const loadedSecond = historyReducer(retried, {
      type: "previewSucceeded",
      scopeKey: SCOPE,
      revisionId: second.id,
      token: 4,
      revision: second,
    });
    expect(loadedSecond.details[second.id]).toEqual(second);

    const dismissed = historyReducer(loadedSecond, {
      type: "previewDismissed",
      scopeKey: SCOPE,
    });
    expect(dismissed.preview).toBeNull();
    expect(dismissed.previewLoading).toBe(false);
    // Details survive closing the preview so reopening stays instant.
    expect(dismissed.details[second.id]).toEqual(second);
  });
});

describe("historyReducer comparison state", () => {
  function withRevisions(
    revisions: readonly DiagramRevisionDetail[],
  ): HistoryState {
    return runActions(initialHistoryState(SCOPE), [
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 1,
      },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: revisions.map(makeSummary),
      },
    ]);
  }

  it("requires two distinct revisions and computes before -> after", () => {
    const before = makeRevision({
      name: "Before",
      sourceVersion: 2,
      document: makeDocument(2, { label: "Old router", edgeLabel: "Old link" }),
    });
    const after = makeRevision({
      name: "After",
      sourceVersion: 3,
      document: makeDocument(3, {
        label: "New router",
        edgeLabel: "Old link",
        extraNode: true,
      }),
    });
    const base = withRevisions([before, after]);

    const noSelection = historyReducer(base, {
      type: "compareStarted",
      scopeKey: SCOPE,
      beforeId: before.id,
      afterId: after.id,
      token: 1,
    });
    expect(noSelection.compareLoading).toBe(false);

    const selected = runActions(base, [
      {
        type: "compareSelectionChanged",
        scopeKey: SCOPE,
        side: "before",
        revisionId: before.id,
      },
      {
        type: "compareSelectionChanged",
        scopeKey: SCOPE,
        side: "after",
        revisionId: before.id,
      },
    ]);
    expect(selected.beforeId).toBe(before.id);
    expect(selected.afterId).toBe("");

    const readySelections = historyReducer(selected, {
      type: "compareSelectionChanged",
      scopeKey: SCOPE,
      side: "after",
      revisionId: after.id,
    });
    const loading = historyReducer(readySelections, {
      type: "compareStarted",
      scopeKey: SCOPE,
      beforeId: before.id,
      afterId: after.id,
      token: 1,
    });
    expect(loading.compareLoading).toBe(true);
    expect(loading.compareError).toBeNull();

    const result = historyReducer(loading, {
      type: "compareSucceeded",
      scopeKey: SCOPE,
      token: 1,
      before,
      after,
    });
    expect(result.compareLoading).toBe(false);
    expect(result.comparison).not.toBeNull();
    expect(result.comparison?.counts).toEqual({
      added: 1,
      removed: 0,
      changed: 1,
    });
    const changed = result.comparison?.changed.find(
      (item) => item.id === "node-1",
    );
    expect(changed?.fields).toEqual([
      {
        field: "label",
        label: "Label",
        before: "Old router",
        after: "New router",
      },
    ]);
    expect(JSON.stringify(result.comparison)).toContain("Old router");
    expect(result.details[before.id]).toEqual(before);
    expect(result.details[after.id]).toEqual(after);
  });

  it("ignores stale comparison responses after the selection changes", () => {
    const first = makeRevision({
      name: "First",
      sourceVersion: 2,
      document: makeDocument(2, { label: "Old" }),
    });
    const second = makeRevision({
      name: "Second",
      sourceVersion: 3,
      document: makeDocument(3, { label: "New" }),
    });
    const third = makeRevision({
      name: "Third",
      sourceVersion: 4,
      document: makeDocument(4, { label: "Newest" }),
    });
    const selected = runActions(withRevisions([first, second, third]), [
      {
        type: "compareSelectionChanged",
        scopeKey: SCOPE,
        side: "before",
        revisionId: first.id,
      },
      {
        type: "compareSelectionChanged",
        scopeKey: SCOPE,
        side: "after",
        revisionId: second.id,
      },
      {
        type: "compareStarted",
        scopeKey: SCOPE,
        beforeId: first.id,
        afterId: second.id,
        token: 1,
      },
    ]);
    expect(selected.compareLoading).toBe(true);

    const changedSelection = historyReducer(selected, {
      type: "compareSelectionChanged",
      scopeKey: SCOPE,
      side: "after",
      revisionId: third.id,
    });
    expect(changedSelection.compareRequest).toBeNull();
    expect(changedSelection.compareLoading).toBe(false);
    expect(changedSelection.comparison).toBeNull();

    const staleResult = historyReducer(changedSelection, {
      type: "compareSucceeded",
      scopeKey: SCOPE,
      token: 1,
      before: first,
      after: second,
    });
    expect(staleResult.comparison).toBeNull();
    const staleError = historyReducer(changedSelection, {
      type: "compareFailed",
      scopeKey: SCOPE,
      token: 1,
      error: ERROR_500,
    });
    expect(staleError.compareError).toBeNull();

    const selectingOtherSide = historyReducer(changedSelection, {
      type: "compareSelectionChanged",
      scopeKey: SCOPE,
      side: "before",
      revisionId: third.id,
    });
    expect(selectingOtherSide.beforeId).toBe(first.id);
  });

  it("keeps selections on failure and allows a retry", () => {
    const before = makeRevision({
      sourceVersion: 2,
      document: makeDocument(2),
    });
    const after = makeRevision({
      sourceVersion: 3,
      document: makeDocument(3),
    });
    const attempt = runActions(withRevisions([before, after]), [
      {
        type: "compareSelectionChanged",
        scopeKey: SCOPE,
        side: "before",
        revisionId: before.id,
      },
      {
        type: "compareSelectionChanged",
        scopeKey: SCOPE,
        side: "after",
        revisionId: after.id,
      },
      {
        type: "compareStarted",
        scopeKey: SCOPE,
        beforeId: before.id,
        afterId: after.id,
        token: 1,
      },
      {
        type: "compareFailed",
        scopeKey: SCOPE,
        token: 1,
        error: ERROR_500,
      },
    ]);
    expect(attempt.compareLoading).toBe(false);
    expect(attempt.compareError).toEqual(ERROR_500);
    expect(attempt.comparison).toBeNull();
    expect(attempt.beforeId).toBe(before.id);
    expect(attempt.afterId).toBe(after.id);

    const retry = historyReducer(attempt, {
      type: "compareStarted",
      scopeKey: SCOPE,
      beforeId: before.id,
      afterId: after.id,
      token: 2,
    });
    expect(retry.compareError).toBeNull();
    expect(retry.compareLoading).toBe(true);
    const succeeded = historyReducer(retry, {
      type: "compareSucceeded",
      scopeKey: SCOPE,
      token: 2,
      before,
      after,
    });
    expect(succeeded.comparison?.identical).toBe(true);
    expect(succeeded.compareError).toBeNull();
  });

  it("does not reuse a stale token for a different pair", () => {
    const first = makeRevision({ sourceVersion: 2 });
    const second = makeRevision({ sourceVersion: 3 });
    const third = makeRevision({ sourceVersion: 4 });
    const started = runActions(withRevisions([first, second, third]), [
      {
        type: "compareSelectionChanged",
        scopeKey: SCOPE,
        side: "before",
        revisionId: first.id,
      },
      {
        type: "compareSelectionChanged",
        scopeKey: SCOPE,
        side: "after",
        revisionId: second.id,
      },
      {
        type: "compareStarted",
        scopeKey: SCOPE,
        beforeId: first.id,
        afterId: second.id,
        token: 7,
      },
    ]);
    const wrongPair = historyReducer(started, {
      type: "compareSucceeded",
      scopeKey: SCOPE,
      token: 7,
      before: first,
      after: third,
    });
    expect(wrongPair.comparison).toBeNull();
    expect(wrongPair.compareLoading).toBe(true);
  });
});

describe("historyReducer reset and helper utilities", () => {
  it("clears cached data on session expiry within the current scope", () => {
    const revision = makeRevision({ sourceVersion: 2 });
    const populated = runActions(initialHistoryState(SCOPE), [
      {
        type: "listRequested",
        scopeKey: SCOPE,
        token: 1,
      },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeSummary(revision)],
      },
      {
        type: "previewRequested",
        scopeKey: SCOPE,
        revisionId: revision.id,
        token: 1,
      },
      {
        type: "previewSucceeded",
        scopeKey: SCOPE,
        revisionId: revision.id,
        token: 1,
        revision,
      },
      {
        type: "nameChanged",
        scopeKey: SCOPE,
        name: "Draft",
      },
    ]);
    const cleared = historyReducer(populated, {
      type: "cleared",
      scopeKey: SCOPE,
    });
    expect(cleared).toEqual(initialHistoryState(SCOPE));
  });

  it("updates an existing summary in place without reordering", () => {
    const first = makeRevision({ sourceVersion: 2 });
    const second = makeRevision({ sourceVersion: 3 });
    const updated = { ...makeSummary(first), name: "Renamed" };
    const next = upsertRevisionSummary(
      [makeSummary(first), makeSummary(second)],
      updated,
    );
    expect(next.map((item) => item.id)).toEqual([first.id, second.id]);
    expect(next[0]?.name).toBe("Renamed");
    const appended = upsertRevisionSummary(next, makeSummary(makeRevision()));
    expect(appended).toHaveLength(3);
  });

  it("unused error fixture stays shaped like the shared envelope", () => {
    expect(ERROR_401.status).toBe(401);
  });
});

describe("revision actions never touch the live graph write path", () => {
  const files = [
    "DiagramHistory.tsx",
    "history.ts",
    "revisionComparison.ts",
    "revisionPresentation.ts",
    "DiagramRevisionPreview.tsx",
    "../api/revisions.ts",
  ];

  it("History and preview modules contain no live-editor, socket or PUT writes", () => {
    for (const file of files) {
      const source = readFileSync(
        fileURLToPath(new URL(file, import.meta.url)),
        "utf8",
      );
      expect(source, file).not.toContain("LiveDiagramEditor");
      expect(source, file).not.toContain("saveDiagram");
      expect(source, file).not.toContain(".enqueue(");
      expect(source, file).not.toContain("updatePresence");
      expect(source, file).not.toContain("setFlowDraft");
      expect(source, file).not.toContain("new WebSocket");
      expect(source, file).not.toContain('method: "PUT"');
      expect(source, file).not.toContain("method: 'PUT'");
      expect(source, file).not.toContain("/ws");
      expect(source, file).not.toContain("fetch(");
    }
  });

  it("scrolls a completed comparison result into view inside the History panel", () => {
    const source = readFileSync(
      fileURLToPath(new URL("DiagramHistory.tsx", import.meta.url)),
      "utf8",
    );
    expect(source).toContain("compareResultRef");
    expect(source).toContain('scrollIntoView({ block: "start" })');
    // The single inspector dialog owns the height-constrained scrolling body,
    // so History scrolls internally instead of extending the page.
    const pageSource = readFileSync(
      fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
      "utf8",
    );
    expect(pageSource).toContain("lg:min-h-0 lg:grid-rows-[minmax(0,1fr)]");
    expect(pageSource).toContain(
      '"min-h-0 min-w-0 flex-1 overflow-y-auto p-3"',
    );
    expect(pageSource).toContain('"grid-cols-[minmax(0,1fr)_320px]"');
    expect(pageSource).not.toContain("inspectorTab");
  });

  it("revision API client uses only GET/POST revision routes", () => {
    const source = readFileSync(
      fileURLToPath(new URL("../api/revisions.ts", import.meta.url)),
      "utf8",
    );
    expect(source).toMatch(/method:\s*"GET"/);
    expect(source).toMatch(/method:\s*"POST"/);
    expect(source).not.toMatch(/method:\s*["'](?:PUT|PATCH|DELETE)["']/);
  });

  it("editor exposes History beside Properties and Comments and overlays the preview", () => {
    const pageSource = readFileSync(
      fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
      "utf8",
    );
    // History is one destination of the single labeled Panel selector.
    expect(pageSource).toContain('id="diagram-inspector-panel"');
    expect(pageSource).toContain("inspectorPanelOptions.map");
    expect(pageSource).not.toContain("aria-pressed");
    // All inspector panels stay mounted; History is hidden rather than
    // unmounted when another panel is active, preserving draft state.
    expect(pageSource).toMatch(
      /inspectorPanel === "history"\s*\?\s*"flex min-w-0 flex-col"\s*:\s*"hidden"/,
    );
    expect(pageSource).toContain("<DiagramHistory");
    expect(pageSource).toContain("<DiagramComments");
    expect(pageSource).toContain(
      "pendingOperationCount={live?.pendingCount ?? 0}",
    );
    expect(pageSource).toContain("recoveryUnconfirmedCount={");
    expect(pageSource).toContain("propertyDraftDirty={propertyDraftDirty}");
    // Preview is an overlay over the still-mounted live React Flow canvas.
    expect(pageSource).toMatch(
      /\{previewRevision !== null \? \(\s*<div className="absolute inset-0 z-10">\s*<DiagramRevisionPreview/,
    );
    expect(pageSource).not.toMatch(
      /previewRevision === null \? \(\s*<ReactFlow/,
    );
    // The live controller lifecycle is independent of preview state.
    const controllerEffect = pageSource.match(
      /useEffect\(\(\) => \{\s*const userId = auth\.user\?\.id;[\s\S]*?new LiveDiagramEditor[\s\S]*?\}, \[workspaceId, diagramId, auth\.user\?\.id, auth\.expireSession, scope\]\);/,
    );
    expect(controllerEffect?.[0]).toBeTruthy();
    expect(controllerEffect?.[0]).not.toContain("previewRevision");
    expect(controllerEffect?.[0]).not.toContain("preview");
    // Revision actions are reached only through the History panel's client,
    // never a direct save/PUT from the editor page.
    expect(pageSource).not.toContain("createRevision");
    expect(pageSource).not.toContain("getRevision(");
    expect(pageSource).not.toContain("listRevisions");
  });
});
