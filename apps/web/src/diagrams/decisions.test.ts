import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type {
  DecisionAuthor,
  DecisionRevisionReference,
  DiagramDecision,
  DiagramRevisionSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import {
  createDecisionsRequestGuard,
  decisionCreateErrorMessage,
  decisionExplanationError,
  decisionRevisionReferenceLabel,
  decisionSummaryMeta,
  decisionTitleError,
  decisionsListErrorMessage,
  decisionsReducer,
  decisionsScopeKey,
  initialDecisionsState,
  upsertDecision,
  type DecisionsAction,
  type DecisionsState,
} from "./decisions.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_USER_ID = "44444444-4444-4444-8444-444444444444";
const SCOPE = decisionsScopeKey(WORKSPACE_ID, DIAGRAM_ID, USER_ID);
const OTHER_SCOPE = decisionsScopeKey(WORKSPACE_ID, DIAGRAM_ID, OTHER_USER_ID);

const AUTHOR: DecisionAuthor = { id: USER_ID, displayName: "Ada Owner" };

const REVISION_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_REVISION_ID = "66666666-6666-4666-8666-666666666666";

const ERROR_400: ApiError = {
  status: 400,
  code: "VALIDATION_ERROR",
  message: "Validation failed.",
};
const ERROR_404: ApiError = {
  status: 404,
  code: "NOT_FOUND",
  message: "Diagram not found.",
};
const ERROR_500: ApiError = {
  status: 500,
  code: "INTERNAL_ERROR",
  message: "Something went wrong. Please try again.",
};

let decisionCounter = 0;

function makeDecision(
  overrides: Partial<DiagramDecision> = {},
): DiagramDecision {
  decisionCounter += 1;
  const id = `00000000-0000-4000-8000-${String(decisionCounter).padStart(12, "0")}`;
  const decision: DiagramDecision = {
    id,
    diagramId: DIAGRAM_ID,
    title: `Decision ${decisionCounter}`,
    explanation: `Explanation ${decisionCounter}`,
    author: AUTHOR,
    revision: null,
    createdAt: new Date(
      Date.UTC(2026, 11, 17, 10, 0, decisionCounter),
    ).toISOString(),
  };
  return { ...decision, ...overrides };
}

function makeRevisionSummary(
  sourceVersion: number,
  name = `Revision ${sourceVersion}`,
): DiagramRevisionSummary {
  return {
    id: `77777777-7777-4777-8777-${String(sourceVersion).padStart(12, "0")}`,
    diagramId: DIAGRAM_ID,
    name,
    sourceVersion,
    author: AUTHOR,
    createdAt: "2026-12-16T10:05:00.000Z",
  };
}

function runActions(
  initial: DecisionsState,
  actions: readonly DecisionsAction[],
): DecisionsState {
  return actions.reduce(decisionsReducer, initial);
}

describe("decisionTitleError and decisionExplanationError", () => {
  it("requires a trimmed title within the shared limits", () => {
    expect(decisionTitleError("")).toBe("Enter a decision title.");
    expect(decisionTitleError("   ")).toBe("Enter a decision title.");
    expect(decisionTitleError("Why this choice")).toBeNull();
    expect(decisionTitleError(` ${"x".repeat(120)} `)).toBeNull();
    expect(decisionTitleError("x".repeat(121))).toBe(
      "Decision titles must be at most 120 characters.",
    );
  });

  it("requires a trimmed explanation within the shared limits", () => {
    expect(decisionExplanationError("")).toBe("Enter an explanation.");
    expect(decisionExplanationError("   \n\t ")).toBe("Enter an explanation.");
    expect(decisionExplanationError("Chose B for latency.")).toBeNull();
    expect(decisionExplanationError(` ${"x".repeat(2000)} `)).toBeNull();
    expect(decisionExplanationError("x".repeat(2001))).toBe(
      "Explanations must be at most 2000 characters.",
    );
  });
});

describe("createDecisionsRequestGuard", () => {
  it("invalidates older tokens and every pending request on demand", () => {
    const guard = createDecisionsRequestGuard();
    const first = guard.next();
    expect(guard.isCurrent(first)).toBe(true);
    const second = guard.next();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
    guard.invalidate();
    expect(guard.isCurrent(second)).toBe(false);
  });
});

describe("decisionsScopeKey", () => {
  it("binds workspace, diagram and account into one key", () => {
    expect(decisionsScopeKey(WORKSPACE_ID, DIAGRAM_ID, USER_ID)).toBe(
      JSON.stringify([WORKSPACE_ID, DIAGRAM_ID, USER_ID]),
    );
    expect(decisionsScopeKey(WORKSPACE_ID, DIAGRAM_ID, OTHER_USER_ID)).not.toBe(
      SCOPE,
    );
  });
});

describe("decisionsReducer list state", () => {
  it("starts empty and preserves the exact server order", () => {
    const state = initialDecisionsState(SCOPE);
    expect(state.scopeKey).toBe(SCOPE);
    expect(state.decisions).toBeNull();
    expect(state.revisions).toBeNull();
    expect(state.preview).toBeNull();
    const older = makeDecision();
    const newer = makeDecision();
    // Deliberately not sorted by createdAt: the reducer must keep the
    // server's served (newest first) order rather than inventing one.
    const next = runActions(state, [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        decisions: [newer, older],
      },
    ]);
    expect(next.listLoading).toBe(false);
    expect(next.decisions?.map((item) => item.id)).toEqual([
      newer.id,
      older.id,
    ]);
  });

  it("ignores stale list responses after a newer request", () => {
    const state = initialDecisionsState(SCOPE);
    const older = makeDecision();
    const newer = makeDecision();
    const next = runActions(state, [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        decisions: [older],
      },
      { type: "listRequested", scopeKey: SCOPE, token: 2 },
      { type: "listRequested", scopeKey: SCOPE, token: 3 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 2,
        decisions: [newer],
      },
    ]);
    expect(next.decisions?.map((item) => item.id)).toEqual([older.id]);
    expect(next.listRefreshing).toBe(true);
    const settled = decisionsReducer(next, {
      type: "listSucceeded",
      scopeKey: SCOPE,
      token: 3,
      decisions: [newer, older],
    });
    expect(settled.decisions?.map((item) => item.id)).toEqual([
      newer.id,
      older.id,
    ]);
    expect(settled.listRefreshing).toBe(false);
  });

  it("keeps a served list when a refresh fails and reports initial failures", () => {
    const decision = makeDecision();
    const loaded = runActions(initialDecisionsState(SCOPE), [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        decisions: [decision],
      },
      { type: "listRequested", scopeKey: SCOPE, token: 2 },
      { type: "listFailed", scopeKey: SCOPE, token: 2, error: ERROR_500 },
    ]);
    expect(loaded.decisions).toHaveLength(1);
    expect(loaded.refreshError).toEqual(ERROR_500);
    expect(loaded.listError).toBeNull();
    expect(loaded.listRefreshing).toBe(false);

    const initialFailure = runActions(initialDecisionsState(SCOPE), [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      { type: "listFailed", scopeKey: SCOPE, token: 1, error: ERROR_404 },
    ]);
    expect(initialFailure.decisions).toBeNull();
    expect(initialFailure.listLoading).toBe(false);
    expect(initialFailure.listError).toEqual(ERROR_404);
  });

  it("drops all panel data and ignores old-scope responses when scope changes", () => {
    const decision = makeDecision();
    const populated = runActions(initialDecisionsState(SCOPE), [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        decisions: [decision],
      },
      { type: "titleChanged", scopeKey: SCOPE, title: "Chose B" },
      { type: "explanationChanged", scopeKey: SCOPE, explanation: "Latency." },
      {
        type: "revisionSelectionChanged",
        scopeKey: SCOPE,
        revisionId: REVISION_ID,
      },
      { type: "revisionsRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "revisionsSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeRevisionSummary(2)],
      },
    ]);
    const switched = decisionsReducer(populated, {
      type: "scopeChanged",
      scopeKey: OTHER_SCOPE,
    });
    expect(switched).toEqual(initialDecisionsState(OTHER_SCOPE));

    const afterLate = runActions(switched, [
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        decisions: [decision],
      },
      {
        type: "createSucceeded",
        scopeKey: SCOPE,
        decision,
      },
      {
        type: "previewRequested",
        scopeKey: SCOPE,
        revisionId: REVISION_ID,
        token: 1,
      },
      {
        type: "revisionsSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeRevisionSummary(2)],
      },
    ]);
    expect(afterLate).toEqual(initialDecisionsState(OTHER_SCOPE));
  });
});

describe("decisionsReducer create state", () => {
  it("blocks a create while a required draft is invalid", () => {
    const noTitle = runActions(initialDecisionsState(SCOPE), [
      {
        type: "explanationChanged",
        scopeKey: SCOPE,
        explanation: "Latency.",
      },
      { type: "createStarted", scopeKey: SCOPE },
    ]);
    expect(noTitle.createPending).toBe(false);

    const noExplanation = runActions(initialDecisionsState(SCOPE), [
      { type: "titleChanged", scopeKey: SCOPE, title: "Chose B" },
      { type: "createStarted", scopeKey: SCOPE },
    ]);
    expect(noExplanation.createPending).toBe(false);
  });

  it("prevents duplicate submits, locks drafts while pending and keeps all three drafts on failure", () => {
    const state = initialDecisionsState(SCOPE);
    const started = runActions(state, [
      { type: "titleChanged", scopeKey: SCOPE, title: "  Chose B  " },
      {
        type: "explanationChanged",
        scopeKey: SCOPE,
        explanation: "Lower latency under load.",
      },
      {
        type: "revisionSelectionChanged",
        scopeKey: SCOPE,
        revisionId: REVISION_ID,
      },
      { type: "createStarted", scopeKey: SCOPE },
      // Duplicate submit while pending is ignored.
      { type: "createStarted", scopeKey: SCOPE },
      // The inputs are locked to the in-flight request.
      { type: "titleChanged", scopeKey: SCOPE, title: "Changed" },
      {
        type: "explanationChanged",
        scopeKey: SCOPE,
        explanation: "Changed.",
      },
      {
        type: "revisionSelectionChanged",
        scopeKey: SCOPE,
        revisionId: OTHER_REVISION_ID,
      },
    ]);
    expect(started.createPending).toBe(true);
    expect(started.titleDraft).toBe("  Chose B  ");
    expect(started.explanationDraft).toBe("Lower latency under load.");
    expect(started.revisionIdDraft).toBe(REVISION_ID);

    const failed = decisionsReducer(started, {
      type: "createFailed",
      scopeKey: SCOPE,
      message: "Select a revision from this diagram.",
    });
    expect(failed.createPending).toBe(false);
    expect(failed.createError).toBe("Select a revision from this diagram.");
    // Draft retention: a rejected revision link is never silently cleared.
    expect(failed.titleDraft).toBe("  Chose B  ");
    expect(failed.explanationDraft).toBe("Lower latency under load.");
    expect(failed.revisionIdDraft).toBe(REVISION_ID);
    expect(failed.createdNotice).toBeNull();

    const retried = decisionsReducer(failed, {
      type: "createStarted",
      scopeKey: SCOPE,
    });
    expect(retried.createError).toBeNull();
    expect(retried.createPending).toBe(true);
  });

  it("clears the drafts on success and records the created notice", () => {
    const created = makeDecision({
      title: "Chose B",
      revision: { id: REVISION_ID, name: "Baseline", sourceVersion: 3 },
    });
    const succeeded = runActions(initialDecisionsState(SCOPE), [
      // An in-flight initial list read started before the create.
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      { type: "titleChanged", scopeKey: SCOPE, title: "Chose B" },
      {
        type: "explanationChanged",
        scopeKey: SCOPE,
        explanation: "Lower latency.",
      },
      {
        type: "revisionSelectionChanged",
        scopeKey: SCOPE,
        revisionId: REVISION_ID,
      },
      { type: "createStarted", scopeKey: SCOPE },
      { type: "createSucceeded", scopeKey: SCOPE, decision: created },
    ]);
    expect(succeeded.createPending).toBe(false);
    expect(succeeded.titleDraft).toBe("");
    expect(succeeded.explanationDraft).toBe("");
    expect(succeeded.revisionIdDraft).toBe("");
    expect(succeeded.createdNotice).toEqual({
      decisionId: created.id,
      title: "Chose B",
    });
    // The list never loaded, so do not present the new note as the whole
    // history; show loading until the follow-up server list arrives.
    expect(succeeded.decisions).toBeNull();
    expect(succeeded.listLoading).toBe(true);
    expect(succeeded.listError).toBeNull();
    expect(succeeded.refreshError).toBeNull();

    // A stale in-flight response can no longer match the bumped token.
    const stale = decisionsReducer(succeeded, {
      type: "listFailed",
      scopeKey: SCOPE,
      token: 1,
      error: ERROR_500,
    });
    expect(stale.listLoading).toBe(true);
    expect(stale.listError).toBeNull();

    const reloaded = runActions(succeeded, [
      { type: "listRequested", scopeKey: SCOPE, token: 2 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 2,
        decisions: [created],
      },
    ]);
    expect(reloaded.listLoading).toBe(false);
    expect(reloaded.decisions?.map((item) => item.id)).toEqual([created.id]);
  });

  it("prepends a confirmed note and ignores a list response started before it", () => {
    const older = makeDecision();
    const created = makeDecision({ title: "Chose C" });
    const loaded = runActions(initialDecisionsState(SCOPE), [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        decisions: [older],
      },
      // An in-flight refresh started before the create.
      { type: "listRequested", scopeKey: SCOPE, token: 2 },
      { type: "titleChanged", scopeKey: SCOPE, title: "Chose C" },
      {
        type: "explanationChanged",
        scopeKey: SCOPE,
        explanation: "Different trade-off.",
      },
      { type: "createStarted", scopeKey: SCOPE },
      { type: "createSucceeded", scopeKey: SCOPE, decision: created },
    ]);
    // Newest first: the confirmed create is prepended, the served entry keeps
    // its position.
    expect(loaded.decisions?.map((item) => item.id)).toEqual([
      created.id,
      older.id,
    ]);
    expect(loaded.listRefreshing).toBe(false);
    const staleList = decisionsReducer(loaded, {
      type: "listSucceeded",
      scopeKey: SCOPE,
      token: 2,
      decisions: [older],
    });
    expect(staleList.decisions?.map((item) => item.id)).toEqual([
      created.id,
      older.id,
    ]);
  });
});

describe("decisionsReducer revision selector state", () => {
  it("loads revision metadata in server order", () => {
    const first = makeRevisionSummary(2);
    const second = makeRevisionSummary(3);
    const requested = decisionsReducer(initialDecisionsState(SCOPE), {
      type: "revisionsRequested",
      scopeKey: SCOPE,
      token: 1,
    });
    expect(requested.revisionsToken).toBe(1);
    expect(requested.revisionsLoading).toBe(true);
    expect(requested.revisionsError).toBeNull();
    const loaded = decisionsReducer(requested, {
      type: "revisionsSucceeded",
      scopeKey: SCOPE,
      token: 1,
      revisions: [second, first],
    });
    expect(loaded.revisions?.map((item) => item.id)).toEqual([
      second.id,
      first.id,
    ]);
    expect(loaded.revisionsLoading).toBe(false);
  });

  it("keeps a served revision list when a refresh fails and reports initial failures", () => {
    const revision = makeRevisionSummary(2);
    const loaded = runActions(initialDecisionsState(SCOPE), [
      { type: "revisionsRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "revisionsSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [revision],
      },
      { type: "revisionsRequested", scopeKey: SCOPE, token: 2 },
      { type: "revisionsFailed", scopeKey: SCOPE, token: 2, error: ERROR_500 },
    ]);
    expect(loaded.revisions?.map((item) => item.id)).toEqual([revision.id]);
    expect(loaded.revisionsLoading).toBe(false);
    expect(loaded.revisionsError).toEqual(ERROR_500);

    const initialFailure = runActions(initialDecisionsState(SCOPE), [
      { type: "revisionsRequested", scopeKey: SCOPE, token: 1 },
      { type: "revisionsFailed", scopeKey: SCOPE, token: 1, error: ERROR_404 },
    ]);
    expect(initialFailure.revisions).toBeNull();
    expect(initialFailure.revisionsLoading).toBe(false);
    expect(initialFailure.revisionsError).toEqual(ERROR_404);
  });

  it("ignores a stale revision response after a newer request", () => {
    const revision = makeRevisionSummary(2);
    const next = runActions(initialDecisionsState(SCOPE), [
      { type: "revisionsRequested", scopeKey: SCOPE, token: 1 },
      { type: "revisionsRequested", scopeKey: SCOPE, token: 2 },
      {
        type: "revisionsSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [revision],
      },
    ]);
    expect(next.revisions).toBeNull();
    expect(next.revisionsLoading).toBe(true);
    expect(next.revisionsError).toBeNull();
  });
});

describe("decisionsReducer preview state", () => {
  it("tracks the linked revision preview with token and revision guards", () => {
    const requested = decisionsReducer(initialDecisionsState(SCOPE), {
      type: "previewRequested",
      scopeKey: SCOPE,
      revisionId: REVISION_ID,
      token: 1,
    });
    expect(requested.preview).toEqual({ revisionId: REVISION_ID, token: 1 });
    expect(requested.previewLoading).toBe(true);
    expect(requested.previewError).toBeNull();

    // A response for an older token cannot settle the current request.
    const staleSuccess = decisionsReducer(requested, {
      type: "previewSucceeded",
      scopeKey: SCOPE,
      revisionId: REVISION_ID,
      token: 2,
    });
    expect(staleSuccess.previewLoading).toBe(true);
    const staleFailure = decisionsReducer(requested, {
      type: "previewFailed",
      scopeKey: SCOPE,
      revisionId: REVISION_ID,
      token: 2,
      error: ERROR_500,
    });
    expect(staleFailure.previewError).toBeNull();

    // A response for a different revision cannot settle this request either.
    const wrongRevision = decisionsReducer(requested, {
      type: "previewSucceeded",
      scopeKey: SCOPE,
      revisionId: OTHER_REVISION_ID,
      token: 1,
    });
    expect(wrongRevision.previewLoading).toBe(true);

    const loaded = decisionsReducer(requested, {
      type: "previewSucceeded",
      scopeKey: SCOPE,
      revisionId: REVISION_ID,
      token: 1,
    });
    expect(loaded.previewLoading).toBe(false);
    expect(loaded.previewError).toBeNull();

    const failed = decisionsReducer(requested, {
      type: "previewFailed",
      scopeKey: SCOPE,
      revisionId: REVISION_ID,
      token: 1,
      error: ERROR_404,
    });
    expect(failed.previewLoading).toBe(false);
    expect(failed.previewError).toEqual(ERROR_404);
    expect(failed.preview).toEqual({ revisionId: REVISION_ID, token: 1 });

    const dismissed = decisionsReducer(failed, {
      type: "previewDismissed",
      scopeKey: SCOPE,
    });
    expect(dismissed.preview).toBeNull();
    expect(dismissed.previewLoading).toBe(false);
    expect(dismissed.previewError).toBeNull();

    // Dismissing without an open preview changes nothing.
    const again = decisionsReducer(dismissed, {
      type: "previewDismissed",
      scopeKey: SCOPE,
    });
    expect(again).toBe(dismissed);
  });
});

describe("decisionsReducer cleared", () => {
  it("clears cached data on session expiry within the current scope", () => {
    const decision = makeDecision();
    const populated = runActions(initialDecisionsState(SCOPE), [
      { type: "listRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "listSucceeded",
        scopeKey: SCOPE,
        token: 1,
        decisions: [decision],
      },
      { type: "titleChanged", scopeKey: SCOPE, title: "Draft" },
      { type: "revisionsRequested", scopeKey: SCOPE, token: 1 },
      {
        type: "revisionsSucceeded",
        scopeKey: SCOPE,
        token: 1,
        revisions: [makeRevisionSummary(2)],
      },
      {
        type: "previewRequested",
        scopeKey: SCOPE,
        revisionId: REVISION_ID,
        token: 1,
      },
    ]);
    const cleared = decisionsReducer(populated, {
      type: "cleared",
      scopeKey: SCOPE,
    });
    expect(cleared).toEqual(initialDecisionsState(SCOPE));
  });
});

describe("upsertDecision", () => {
  it("prepends a confirmed create and replaces an existing entry in place", () => {
    const first = makeDecision();
    const second = makeDecision();
    const third = makeDecision();
    // Server order is newest first; an arbitrary served order must never be
    // reordered by an upsert.
    const served = [third, first, second];

    const appended = upsertDecision(served, makeDecision());
    expect(appended).toHaveLength(4);
    expect(appended[0]?.id).not.toBe(third.id);
    expect(appended.slice(1).map((item) => item.id)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);

    const replaced = upsertDecision(served, { ...second, title: "Renamed" });
    expect(replaced.map((item) => item.id)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);
    expect(replaced[2]?.title).toBe("Renamed");
  });
});

describe("decision error mapping and formatting", () => {
  it("maps list failures to sanitized copy", () => {
    expect(decisionsListErrorMessage(ERROR_404)).toBe(
      "Decisions are unavailable for this diagram.",
    );
    expect(decisionsListErrorMessage(ERROR_400)).toBe(
      "This diagram link is invalid.",
    );
    expect(decisionsListErrorMessage(ERROR_500)).toBe(
      "Something went wrong. Please try again.",
    );
  });

  it("maps create failures with the revision link message first", () => {
    expect(
      decisionCreateErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Validation failed.",
        fieldErrors: {
          revisionId: "Select a revision from this diagram.",
          title: "Enter a decision title.",
        },
      }),
    ).toBe("Select a revision from this diagram.");
    expect(
      decisionCreateErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Validation failed.",
        fieldErrors: { explanation: "Enter an explanation." },
      }),
    ).toBe("Enter an explanation.");
    expect(
      decisionCreateErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Validation failed.",
        fieldErrors: {
          form: "This diagram has reached the maximum of 200 decisions.",
        },
      }),
    ).toBe("This diagram has reached the maximum of 200 decisions.");
    expect(decisionCreateErrorMessage(ERROR_404)).toBe(
      "This diagram is no longer available. Reload to check access.",
    );
    expect(decisionCreateErrorMessage(ERROR_500)).toBe(
      "Something went wrong. Please try again.",
    );
  });

  it("formats list metadata and revision references for display", () => {
    const decision = makeDecision({
      author: { id: USER_ID, displayName: "Ada Owner" },
      createdAt: "2026-12-16T10:05:00.000Z",
    });
    expect(decisionSummaryMeta(decision)).toBe(
      "Ada Owner · 16 Dec 2026, 10:05 UTC",
    );
    const reference: DecisionRevisionReference = {
      id: REVISION_ID,
      name: "Baseline",
      sourceVersion: 3,
    };
    expect(decisionRevisionReferenceLabel(reference)).toBe(
      "Baseline · Version 3",
    );
  });
});

describe("decision actions never touch the live graph write path", () => {
  it("the Decisions module is pure: no live-editor, socket or HTTP writes", () => {
    const source = readFileSync(
      fileURLToPath(new URL("decisions.ts", import.meta.url)),
      "utf8",
    );
    expect(source).not.toContain("LiveDiagramEditor");
    expect(source).not.toContain("saveDiagram");
    expect(source).not.toContain(".enqueue(");
    expect(source).not.toContain("updatePresence");
    expect(source).not.toContain("setFlowDraft");
    expect(source).not.toContain("new WebSocket");
    expect(source).not.toContain('method: "PUT"');
    expect(source).not.toContain("method: 'PUT'");
    expect(source).not.toContain("/ws");
    expect(source).not.toContain("fetch(");
    // No React (or React DOM) import: the module is pure state and text.
    expect(source).not.toMatch(/from ["']react/);
  });

  it("the Decisions panel and API client stay HTTP-only", () => {
    for (const file of ["DiagramDecisions.tsx", "../api/decisions.ts"]) {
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
    // Linked notes must open the page-level read-only preview through the
    // shared callback; the panel never renders a second viewer itself.
    const panel = readFileSync(
      fileURLToPath(new URL("DiagramDecisions.tsx", import.meta.url)),
      "utf8",
    );
    expect(panel).not.toContain("DiagramRevisionPreview");
    expect(panel).toContain("onPreviewChangeRef.current(");
  });

  it("keeps Open snapshot legible beside a long revision reference in the narrow row", () => {
    const panel = readFileSync(
      fileURLToPath(new URL("DiagramDecisions.tsx", import.meta.url)),
      "utf8",
    );
    // The action row wraps instead of squeezing the action, the action label
    // never splits across two lines, and the revision reference can wrap
    // (including long unbroken names) without widening the inspector.
    expect(panel).toContain(
      'className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1"',
    );
    expect(panel).toContain(
      'className="parley-link inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-helper"',
    );
    expect(panel).toContain(
      'className="min-w-0 break-words text-helper text-text-secondary"',
    );
  });

  it("editor exposes Decisions as an inspector destination", () => {
    const pageSource = readFileSync(
      fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
      "utf8",
    );
    // Decisions is one destination of the single labeled Panel selector.
    expect(pageSource).toContain('id="diagram-inspector-panel"');
    expect(pageSource).toContain("<DiagramDecisions");
    expect(pageSource).not.toContain("aria-pressed");
    // The panel stays mounted like its siblings; it is hidden rather than
    // unmounted when another panel is active, preserving drafts.
    expect(pageSource).toMatch(
      /inspectorPanel === "decisions"\s*\?\s*"flex min-w-0 flex-col"\s*:\s*"hidden"/,
    );
    // The selector data is fetched only while the panel is visible and the
    // inspector itself is open, including a narrow sheet.
    expect(pageSource).toMatch(
      /visible=\{\s*inspectorSurface !== "closed" &&\s*inspectorPanel === "decisions"\s*\}/,
    );
    // Linked notes route through the shared page preview state exactly like
    // the History panel does.
    expect(pageSource).toMatch(
      /previewingRevisionId=\{previewRevision\?\.id \?\? null\}[\s\S]*?onPreviewChange=\{handleDecisionsPreviewChange\}/,
    );
  });
});
