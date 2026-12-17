import {
  decisionLimits,
  type DecisionRevisionReference,
  type DiagramDecision,
  type DiagramRevisionSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { formatCommentTimestamp } from "./comments.ts";

/**
 * Pure state and presentation rules for the diagram Decisions panel (S10B).
 *
 * The reducer owns every Decisions transition — list reads and refreshes, the
 * title/explanation/revision-link drafts, decision submission, the revision
 * metadata for the optional link selector and its read-only revision preview —
 * so stale responses can never overwrite a newer selection or another
 * diagram/account scope. A failed create keeps all three typed drafts, so a
 * rejected revision link is never silently cleared into an unlinked note. The
 * React component only maps API outcomes onto these actions. Nothing here
 * touches the live editor, socket, live graph or presence.
 */

export function decisionsScopeKey(
  workspaceId: string,
  diagramId: string,
  userId: string,
): string {
  return JSON.stringify([workspaceId, diagramId, userId]);
}

/**
 * Request generations for Decisions reads. A newer request invalidates older
 * tokens, and invalidate() drops in-flight work when a selection or scope
 * changes, so a late response is ignored before it can reach the reducer.
 */
export function createDecisionsRequestGuard() {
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

export type DecisionsState = {
  scopeKey: string;
  /** Server-ordered decision metadata (newest first); null until a read succeeds. */
  decisions: DiagramDecision[] | null;
  listLoading: boolean;
  listRefreshing: boolean;
  listError: ApiError | null;
  refreshError: ApiError | null;
  listToken: number;
  titleDraft: string;
  explanationDraft: string;
  /** "" means the note is created without a revision link. */
  revisionIdDraft: string;
  createPending: boolean;
  createError: string | null;
  createdNotice: { decisionId: string; title: string } | null;
  /** Revision metadata for the optional link selector; null until a read succeeds. */
  revisions: DiagramRevisionSummary[] | null;
  revisionsLoading: boolean;
  revisionsError: ApiError | null;
  revisionsToken: number;
  preview: { revisionId: string; token: number } | null;
  previewLoading: boolean;
  previewError: ApiError | null;
};

export function initialDecisionsState(scopeKey = ""): DecisionsState {
  return {
    scopeKey,
    decisions: null,
    listLoading: false,
    listRefreshing: false,
    listError: null,
    refreshError: null,
    listToken: 0,
    titleDraft: "",
    explanationDraft: "",
    revisionIdDraft: "",
    createPending: false,
    createError: null,
    createdNotice: null,
    revisions: null,
    revisionsLoading: false,
    revisionsError: null,
    revisionsToken: 0,
    preview: null,
    previewLoading: false,
    previewError: null,
  };
}

export type DecisionsAction =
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
      decisions: DiagramDecision[];
    }
  | {
      type: "listFailed";
      scopeKey: string;
      token: number;
      error: ApiError;
    }
  | { type: "titleChanged"; scopeKey: string; title: string }
  | { type: "explanationChanged"; scopeKey: string; explanation: string }
  | {
      type: "revisionSelectionChanged";
      scopeKey: string;
      revisionId: string;
    }
  | { type: "createStarted"; scopeKey: string }
  | {
      type: "createSucceeded";
      scopeKey: string;
      decision: DiagramDecision;
    }
  | { type: "createFailed"; scopeKey: string; message: string }
  | {
      type: "revisionsRequested";
      scopeKey: string;
      token: number;
    }
  | {
      type: "revisionsSucceeded";
      scopeKey: string;
      token: number;
      revisions: DiagramRevisionSummary[];
    }
  | {
      type: "revisionsFailed";
      scopeKey: string;
      token: number;
      error: ApiError;
    }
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
    }
  | {
      type: "previewFailed";
      scopeKey: string;
      revisionId: string;
      token: number;
      error: ApiError;
    }
  | { type: "previewDismissed"; scopeKey: string }
  /** Drops all panel data (session expiry or access denial). */
  | { type: "cleared"; scopeKey: string };

export function decisionTitleError(title: string): string | null {
  const trimmed = title.trim();
  if (trimmed.length < decisionLimits.titleMinLength) {
    return "Enter a decision title.";
  }
  if (trimmed.length > decisionLimits.titleMaxLength) {
    return `Decision titles must be at most ${decisionLimits.titleMaxLength} characters.`;
  }
  return null;
}

export function decisionExplanationError(explanation: string): string | null {
  const trimmed = explanation.trim();
  if (trimmed.length < decisionLimits.explanationMinLength) {
    return "Enter an explanation.";
  }
  if (trimmed.length > decisionLimits.explanationMaxLength) {
    return `Explanations must be at most ${decisionLimits.explanationMaxLength} characters.`;
  }
  return null;
}

/**
 * Server lists are newest first. A confirmed create is the newest entry, so
 * it prepends when absent; a matching id is updated in place. Existing
 * entries are never reordered.
 */
export function upsertDecision(
  decisions: readonly DiagramDecision[],
  decision: DiagramDecision,
): DiagramDecision[] {
  const index = decisions.findIndex((item) => item.id === decision.id);
  if (index === -1) {
    return [decision, ...decisions];
  }
  const next = [...decisions];
  next[index] = decision;
  return next;
}

/** Load/refresh failures keep the sanitized envelope without resource leaks. */
export function decisionsListErrorMessage(error: ApiError): string {
  if (error.status === 404) {
    return "Decisions are unavailable for this diagram.";
  }
  if (error.status === 400) {
    return "This diagram link is invalid.";
  }
  return error.message;
}

/**
 * Submit failures surface the server field message when there is one — the
 * revision link first, because an unknown, malformed or foreign revision is
 * the most specific documented failure — then title, explanation and the
 * per-diagram bound message, keeping the sanitized envelope otherwise.
 */
export function decisionCreateErrorMessage(error: ApiError): string {
  const fields = error.fieldErrors ?? {};
  if (fields.revisionId) {
    return fields.revisionId;
  }
  if (fields.title) {
    return fields.title;
  }
  if (fields.explanation) {
    return fields.explanation;
  }
  if (fields.form) {
    return fields.form;
  }
  if (error.status === 404) {
    return "This diagram is no longer available. Reload to check access.";
  }
  return error.message;
}

export function decisionSummaryMeta(decision: DiagramDecision): string {
  return `${decision.author.displayName} · ${formatCommentTimestamp(decision.createdAt)}`;
}

export function decisionRevisionReferenceLabel(
  revision: DecisionRevisionReference,
): string {
  return `${revision.name} · Version ${revision.sourceVersion}`;
}

export function decisionsReducer(
  state: DecisionsState,
  action: DecisionsAction,
): DecisionsState {
  if (action.type === "scopeChanged") {
    if (action.scopeKey === state.scopeKey) {
      return state;
    }
    return initialDecisionsState(action.scopeKey);
  }
  if (action.scopeKey !== state.scopeKey) {
    return state;
  }

  switch (action.type) {
    case "listRequested":
      return {
        ...state,
        listToken: action.token,
        listLoading: state.decisions === null,
        listRefreshing: state.decisions !== null,
        ...(state.decisions === null
          ? { listError: null }
          : { refreshError: null }),
      };
    case "listSucceeded":
      if (action.token !== state.listToken) {
        return state;
      }
      return {
        ...state,
        // Preserve the exact server order (newest first).
        decisions: [...action.decisions],
        listLoading: false,
        listRefreshing: false,
        listError: null,
        refreshError: null,
      };
    case "listFailed":
      if (action.token !== state.listToken) {
        return state;
      }
      if (state.decisions === null) {
        // No data yet: this reads as a load failure. Both busy flags clear so
        // the Refresh control can never stay disabled and spinning.
        return {
          ...state,
          listLoading: false,
          listRefreshing: false,
          listError: action.error,
        };
      }
      // A failed refresh keeps the served list and reports staleness.
      return {
        ...state,
        listRefreshing: false,
        refreshError: action.error,
      };
    case "titleChanged":
      if (state.createPending) {
        return state;
      }
      return {
        ...state,
        titleDraft: action.title,
        createError: null,
        createdNotice: null,
      };
    case "explanationChanged":
      if (state.createPending) {
        return state;
      }
      return {
        ...state,
        explanationDraft: action.explanation,
        createError: null,
        createdNotice: null,
      };
    case "revisionSelectionChanged":
      if (state.createPending) {
        return state;
      }
      return {
        ...state,
        revisionIdDraft: action.revisionId,
        createError: null,
        createdNotice: null,
      };
    case "createStarted":
      // Duplicate guard plus the shared draft validation: a create never
      // starts while one is in flight or a required draft is invalid.
      if (
        state.createPending ||
        decisionTitleError(state.titleDraft) ||
        decisionExplanationError(state.explanationDraft)
      ) {
        return state;
      }
      return {
        ...state,
        createPending: true,
        createError: null,
        createdNotice: null,
      };
    case "createSucceeded": {
      const hadList = state.decisions !== null;
      return {
        ...state,
        // Any in-flight list read started before this create could answer
        // without the new note; its token no longer matches.
        listToken: state.listToken + 1,
        // Without a loaded list a lone note would look like the complete
        // history. Keep the list unloaded and show loading until the
        // component's follow-up list read returns the full server-ordered
        // list.
        decisions: hadList
          ? upsertDecision(state.decisions ?? [], action.decision)
          : null,
        listLoading: !hadList,
        listRefreshing: false,
        listError: null,
        refreshError: null,
        titleDraft: "",
        explanationDraft: "",
        revisionIdDraft: "",
        createPending: false,
        createError: null,
        createdNotice: {
          decisionId: action.decision.id,
          title: action.decision.title,
        },
      };
    }
    case "createFailed":
      // All three drafts are kept verbatim for a deliberate retry; a rejected
      // revision link is never silently cleared into an unlinked note.
      return {
        ...state,
        createPending: false,
        createError: action.message,
      };
    case "revisionsRequested":
      return {
        ...state,
        revisionsToken: action.token,
        revisionsLoading: state.revisions === null,
        revisionsError: null,
      };
    case "revisionsSucceeded":
      if (action.token !== state.revisionsToken) {
        return state;
      }
      return {
        ...state,
        // Preserve the served server order (oldest first) for the selector.
        revisions: [...action.revisions],
        revisionsLoading: false,
        revisionsError: null,
      };
    case "revisionsFailed":
      if (action.token !== state.revisionsToken) {
        return state;
      }
      if (state.revisions === null) {
        return {
          ...state,
          revisionsLoading: false,
          revisionsError: action.error,
        };
      }
      // A failed refresh keeps the served list; the selector stays usable.
      return {
        ...state,
        revisionsError: action.error,
      };
    case "previewRequested":
      return {
        ...state,
        preview: { revisionId: action.revisionId, token: action.token },
        previewLoading: true,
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
    case "cleared":
      return initialDecisionsState(state.scopeKey);
  }
}
