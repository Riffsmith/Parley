import {
  revisionLimits,
  type DiagramRevisionDetail,
  type DiagramRevisionSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import {
  compareRevisionDocuments,
  type RevisionComparison,
} from "./revisionComparison.ts";

/**
 * Pure state and presentation rules for the diagram History panel (S9B).
 *
 * The reducer owns every History transition — list reads and refreshes, the
 * revision-name draft, capture submissions, preview detail requests, the
 * Before/After comparison pair and its result — so stale responses can never
 * overwrite a newer selection or another diagram/account scope, and a failed
 * capture keeps the typed name. The React component only maps API outcomes
 * onto these actions. Nothing here touches the live editor, socket, live graph
 * or presence.
 */

export type HistoryScope = {
  workspaceId: string;
  diagramId: string;
  userId: string;
};

export function historyScopeKey(
  workspaceId: string,
  diagramId: string,
  userId: string,
): string {
  return JSON.stringify([workspaceId, diagramId, userId]);
}

/**
 * Request generations for History reads. A newer request invalidates older
 * tokens, and invalidate() drops in-flight work when a selection or scope
 * changes, so a late response is ignored before it can reach the reducer.
 */
export function createHistoryRequestGuard() {
  let generation = 0;
  return {
    next(): number {
      generation += 1;
      return generation;
    },
    isCurrent(token: number): boolean {
      return token === generation;
    },
    invalidate(): void {
      generation += 1;
    },
  };
}

export type HistoryPreviewRequest = {
  revisionId: string;
  token: number;
};

export type HistoryCompareRequest = {
  beforeId: string;
  afterId: string;
  token: number;
};

export type HistoryCreatedNotice = {
  revisionId: string;
  name: string;
  sourceVersion: number;
};

export type HistoryState = {
  scopeKey: string;
  /** Server-ordered revision metadata; null until a list read succeeds. */
  revisions: DiagramRevisionSummary[] | null;
  listLoading: boolean;
  listRefreshing: boolean;
  listError: ApiError | null;
  refreshError: ApiError | null;
  listToken: number;
  nameDraft: string;
  createPending: boolean;
  createError: string | null;
  createdNotice: HistoryCreatedNotice | null;
  /** Immutable revision details already fetched for preview or comparison. */
  details: Record<string, DiagramRevisionDetail>;
  preview: HistoryPreviewRequest | null;
  previewLoading: boolean;
  previewError: ApiError | null;
  beforeId: string;
  afterId: string;
  compareRequest: HistoryCompareRequest | null;
  compareLoading: boolean;
  compareError: ApiError | null;
  comparison: RevisionComparison | null;
};

export function initialHistoryState(scopeKey = ""): HistoryState {
  return {
    scopeKey,
    revisions: null,
    listLoading: false,
    listRefreshing: false,
    listError: null,
    refreshError: null,
    listToken: 0,
    nameDraft: "",
    createPending: false,
    createError: null,
    createdNotice: null,
    details: {},
    preview: null,
    previewLoading: false,
    previewError: null,
    beforeId: "",
    afterId: "",
    compareRequest: null,
    compareLoading: false,
    compareError: null,
    comparison: null,
  };
}

export type HistoryAction =
  | { type: "scopeChanged"; scopeKey: string }
  | {
      type: "listRequested";
      scopeKey: string;
      token: number;
    }
  | {
      type: "listSucceeded";
      scopeKey: string;
      token: number;
      revisions: DiagramRevisionSummary[];
    }
  | {
      type: "listFailed";
      scopeKey: string;
      token: number;
      error: ApiError;
    }
  | { type: "nameChanged"; scopeKey: string; name: string }
  | { type: "createStarted"; scopeKey: string }
  | {
      type: "createSucceeded";
      scopeKey: string;
      revision: DiagramRevisionDetail;
    }
  | { type: "createFailed"; scopeKey: string; message: string }
  | {
      type: "previewRequested";
      scopeKey: string;
      revisionId: string;
      token: number;
    }
  | {
      type: "previewSucceeded";
      scopeKey: string;
      revisionId: string;
      token: number;
      revision: DiagramRevisionDetail;
    }
  | {
      type: "previewFailed";
      scopeKey: string;
      revisionId: string;
      token: number;
      error: ApiError;
    }
  | { type: "previewDismissed"; scopeKey: string }
  | {
      type: "compareSelectionChanged";
      scopeKey: string;
      side: "before" | "after";
      revisionId: string;
    }
  | {
      type: "compareStarted";
      scopeKey: string;
      beforeId: string;
      afterId: string;
      token: number;
    }
  | {
      type: "compareSucceeded";
      scopeKey: string;
      token: number;
      before: DiagramRevisionDetail;
      after: DiagramRevisionDetail;
    }
  | {
      type: "compareFailed";
      scopeKey: string;
      token: number;
      error: ApiError;
    }
  /** Drops all panel data (session expiry or access denial). */
  | { type: "cleared"; scopeKey: string };

export function revisionSummaryOf(
  revision: DiagramRevisionDetail,
): DiagramRevisionSummary {
  return {
    id: revision.id,
    diagramId: revision.diagramId,
    name: revision.name,
    sourceVersion: revision.sourceVersion,
    author: revision.author,
    createdAt: revision.createdAt,
  };
}

/**
 * Server lists are oldest first. A confirmed capture is the newest entry, so
 * it appends when absent; a matching id is updated in place.
 */
export function upsertRevisionSummary(
  revisions: readonly DiagramRevisionSummary[],
  summary: DiagramRevisionSummary,
): DiagramRevisionSummary[] {
  const index = revisions.findIndex((item) => item.id === summary.id);
  if (index === -1) {
    return [...revisions, summary];
  }
  const next = [...revisions];
  next[index] = summary;
  return next;
}

export function historyCreateNameError(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < revisionLimits.nameMinLength) {
    return "Enter a revision name.";
  }
  if (trimmed.length > revisionLimits.nameMaxLength) {
    return `Revision names must be at most ${revisionLimits.nameMaxLength} characters.`;
  }
  return null;
}

/**
 * Explains why saving a revision must wait while local edits are unconfirmed.
 * Pending socket operations settle automatically; recovered unconfirmed work
 * needs its notice dismissed/resolved; an unsaved Properties draft must be
 * committed or discarded before the snapshot is requested.
 */
export function revisionSaveBlockedMessage(input: {
  pendingOperations: number;
  recoveryUnconfirmed: number;
  propertyDraftDirty: boolean;
}): string | null {
  if (input.pendingOperations > 0) {
    return input.pendingOperations === 1
      ? "Wait for 1 local change to finish saving before saving a revision."
      : `Wait for ${input.pendingOperations} local changes to finish saving before saving a revision.`;
  }
  if (input.recoveryUnconfirmed > 0) {
    return "Dismiss the unconfirmed recovery notice before saving a revision.";
  }
  if (input.propertyDraftDirty) {
    return "Save or discard the unsaved text in Properties before saving a revision.";
  }
  return null;
}

function addDetail(
  details: Record<string, DiagramRevisionDetail>,
  revision: DiagramRevisionDetail,
): Record<string, DiagramRevisionDetail> {
  return { ...details, [revision.id]: revision };
}

function clearCompareOutcome(state: HistoryState): HistoryState {
  return {
    ...state,
    compareRequest: null,
    compareLoading: false,
    compareError: null,
    comparison: null,
  };
}

export function historyReducer(
  state: HistoryState,
  action: HistoryAction,
): HistoryState {
  if (action.type === "scopeChanged") {
    if (action.scopeKey === state.scopeKey) {
      return state;
    }
    return initialHistoryState(action.scopeKey);
  }
  if (action.scopeKey !== state.scopeKey) {
    return state;
  }

  switch (action.type) {
    case "listRequested":
      return {
        ...state,
        listToken: action.token,
        listLoading: state.revisions === null,
        listRefreshing: state.revisions !== null,
        ...(state.revisions === null
          ? { listError: null }
          : { refreshError: null }),
      };
    case "listSucceeded":
      if (action.token !== state.listToken) {
        return state;
      }
      return {
        ...state,
        // Preserve the exact server order (oldest first).
        revisions: [...action.revisions],
        listLoading: false,
        listRefreshing: false,
        listError: null,
        refreshError: null,
      };
    case "listFailed":
      if (action.token !== state.listToken) {
        return state;
      }
      if (state.revisions === null) {
        return {
          ...state,
          listLoading: false,
          listRefreshing: false,
          listError: action.error,
        };
      }
      return {
        ...state,
        listRefreshing: false,
        refreshError: action.error,
      };
    case "nameChanged":
      if (state.createPending) {
        return state;
      }
      return {
        ...state,
        nameDraft: action.name,
        createError: null,
        createdNotice: null,
      };
    case "createStarted":
      if (state.createPending || historyCreateNameError(state.nameDraft)) {
        return state;
      }
      return {
        ...state,
        createPending: true,
        createError: null,
        createdNotice: null,
      };
    case "createSucceeded": {
      const summary = revisionSummaryOf(action.revision);
      const hadList = state.revisions !== null;
      return {
        ...state,
        // Any in-flight list read started before this capture could answer
        // without the new revision; its token no longer matches.
        listToken: state.listToken + 1,
        // Without a loaded list a lone summary would look like the complete
        // history. Keep the list unloaded and show loading until the
        // component's follow-up list read returns the full server-ordered list.
        revisions: hadList
          ? upsertRevisionSummary(state.revisions ?? [], summary)
          : null,
        listLoading: !hadList,
        listRefreshing: false,
        listError: null,
        refreshError: null,
        nameDraft: "",
        createPending: false,
        createError: null,
        createdNotice: {
          revisionId: action.revision.id,
          name: action.revision.name,
          sourceVersion: action.revision.sourceVersion,
        },
        details: addDetail(state.details, action.revision),
      };
    }
    case "createFailed":
      return {
        ...state,
        createPending: false,
        createError: action.message,
      };
    case "previewRequested":
      return {
        ...state,
        preview: { revisionId: action.revisionId, token: action.token },
        previewLoading: state.details[action.revisionId] === undefined,
        previewError: null,
      };
    case "previewSucceeded":
      if (
        state.preview === null ||
        state.preview.token !== action.token ||
        state.preview.revisionId !== action.revisionId
      ) {
        return state;
      }
      return {
        ...state,
        details: addDetail(state.details, action.revision),
        previewLoading: false,
        previewError: null,
      };
    case "previewFailed":
      if (
        state.preview === null ||
        state.preview.token !== action.token ||
        state.preview.revisionId !== action.revisionId
      ) {
        return state;
      }
      return {
        ...state,
        previewLoading: false,
        previewError: action.error,
      };
    case "previewDismissed":
      if (state.preview === null) {
        return state;
      }
      return {
        ...state,
        preview: null,
        previewLoading: false,
        previewError: null,
      };
    case "compareSelectionChanged": {
      if (action.side === "before") {
        if (action.revisionId !== "" && action.revisionId === state.afterId) {
          return state;
        }
        return clearCompareOutcome({
          ...state,
          beforeId: action.revisionId,
        });
      }
      if (action.revisionId !== "" && action.revisionId === state.beforeId) {
        return state;
      }
      return clearCompareOutcome({
        ...state,
        afterId: action.revisionId,
      });
    }
    case "compareStarted":
      if (
        action.beforeId === "" ||
        action.afterId === "" ||
        action.beforeId === action.afterId ||
        state.compareLoading ||
        action.beforeId !== state.beforeId ||
        action.afterId !== state.afterId
      ) {
        return state;
      }
      return {
        ...state,
        compareRequest: {
          beforeId: action.beforeId,
          afterId: action.afterId,
          token: action.token,
        },
        compareLoading: true,
        compareError: null,
        comparison: null,
      };
    case "compareSucceeded":
      if (
        state.compareRequest === null ||
        state.compareRequest.token !== action.token ||
        state.compareRequest.beforeId !== action.before.id ||
        state.compareRequest.afterId !== action.after.id
      ) {
        return state;
      }
      return {
        ...state,
        details: addDetail(
          addDetail(state.details, action.before),
          action.after,
        ),
        compareLoading: false,
        compareError: null,
        comparison: compareRevisionDocuments(
          action.before.document,
          action.after.document,
        ),
      };
    case "compareFailed":
      if (
        state.compareRequest === null ||
        state.compareRequest.token !== action.token
      ) {
        return state;
      }
      return {
        ...state,
        compareLoading: false,
        compareError: action.error,
        comparison: null,
      };
    case "cleared":
      return initialHistoryState(state.scopeKey);
  }
}
