import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { RefreshCw } from "lucide-react";
import { decisionLimits, type DiagramRevisionDetail } from "@parley/shared";
import { createDecision, listDecisions } from "../api/decisions.ts";
import { getRevision, listRevisions } from "../api/revisions.ts";
import { FormAlert } from "../components/FormAlert.tsx";
import { Spinner } from "../components/Spinner.tsx";
import { isRetryableError } from "../workspaces/presentation.ts";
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
} from "./decisions.ts";
import { keepDeletionInInspector } from "./properties.ts";
import {
  revisionDetailErrorMessage,
  revisionOptionLabel,
} from "./revisionPresentation.ts";

/**
 * The diagram Decisions panel (S10B): the title/explanation/optional-revision
 * composer and the server-ordered list of recorded decision notes. Every
 * request is HTTP-only against the S10A decision routes (and the revision
 * routes for the optional link selector and snapshots); nothing here touches
 * the live editor, socket, live graph or presence, and data updates only via
 * the mount read, the explicit Refresh button and create responses. A linked
 * note opens the existing page-level read-only revision preview through
 * `onPreviewChange`; this panel never renders a preview itself.
 */
export function DiagramDecisions({
  workspaceId,
  diagramId,
  userId,
  visible,
  previewingRevisionId,
  onPreviewChange,
  onSessionExpired,
}: {
  workspaceId: string;
  diagramId: string;
  userId: string;
  visible: boolean;
  previewingRevisionId: string | null;
  onPreviewChange: (revision: DiagramRevisionDetail | null) => void;
  onSessionExpired: (expectedUserId: string) => void;
}) {
  const scopeKey = decisionsScopeKey(workspaceId, diagramId, userId);
  const [state, dispatch] = useReducer(
    decisionsReducer,
    scopeKey,
    initialDecisionsState,
  );
  const [listReloadGeneration, setListReloadGeneration] = useState(0);
  const [revisionsGeneration, setRevisionsGeneration] = useState(0);
  const mountedRef = useRef(true);
  const scopeRef = useRef(scopeKey);
  const createPendingRef = useRef(false);
  const listGuardRef = useRef(createDecisionsRequestGuard());
  const createGuardRef = useRef(createDecisionsRequestGuard());
  const revisionsGuardRef = useRef(createDecisionsRequestGuard());
  const previewGuardRef = useRef(createDecisionsRequestGuard());
  const previewingRef = useRef<string | null>(previewingRevisionId);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onPreviewChangeRef = useRef(onPreviewChange);
  const onSessionExpiredRef = useRef(onSessionExpired);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    onPreviewChangeRef.current = onPreviewChange;
    onSessionExpiredRef.current = onSessionExpired;
  }, [onPreviewChange, onSessionExpired]);

  /**
   * A 401 drops every cached decision and anything open, then routes through
   * the shared session-expiry flow for this account.
   */
  const expireSession = useCallback((): void => {
    createPendingRef.current = false;
    listGuardRef.current.invalidate();
    createGuardRef.current.invalidate();
    revisionsGuardRef.current.invalidate();
    previewGuardRef.current.invalidate();
    dispatch({ type: "cleared", scopeKey });
    onPreviewChangeRef.current(null);
    onSessionExpiredRef.current(userId);
  }, [scopeKey, userId]);

  // A diagram or account change drops all panel state, invalidates in-flight
  // requests and closes any preview belonging to the previous scope.
  useEffect(() => {
    scopeRef.current = scopeKey;
    createPendingRef.current = false;
    listGuardRef.current.invalidate();
    createGuardRef.current.invalidate();
    revisionsGuardRef.current.invalidate();
    previewGuardRef.current.invalidate();
    dispatch({ type: "scopeChanged", scopeKey });
    onPreviewChangeRef.current(null);
  }, [workspaceId, diagramId, userId, scopeKey]);

  useEffect(() => {
    const token = listGuardRef.current.next();
    dispatch({ type: "listRequested", scopeKey, token });
    const controller = new AbortController();
    void listDecisions(workspaceId, diagramId, controller.signal).then(
      (result) => {
        if (!mountedRef.current || !listGuardRef.current.isCurrent(token)) {
          return;
        }
        if (!result.ok) {
          if (result.error.status === 401) {
            expireSession();
            return;
          }
          dispatch({
            type: "listFailed",
            scopeKey,
            token,
            error: result.error,
          });
          return;
        }
        dispatch({
          type: "listSucceeded",
          scopeKey,
          token,
          decisions: result.data.decisions,
        });
      },
    );
    return () => {
      controller.abort();
    };
    // One list read per scope plus explicit retries/refreshes and the
    // post-create follow-up read. Every response is applied only while its
    // scope and request generation are current.
  }, [
    workspaceId,
    diagramId,
    userId,
    scopeKey,
    listReloadGeneration,
    expireSession,
  ]);

  // The optional-link selector data is fetched once per scope while the panel
  // is visible, so a hidden panel adds no request and re-showing the tab does
  // not re-read it. Retry after failure bumps revisionsGeneration, and the
  // explicit Refresh re-reads the list deliberately.
  useEffect(() => {
    if (!visible || state.revisions !== null) {
      return;
    }
    const token = revisionsGuardRef.current.next();
    dispatch({ type: "revisionsRequested", scopeKey, token });
    void listRevisions(workspaceId, diagramId).then((result) => {
      if (!mountedRef.current || !revisionsGuardRef.current.isCurrent(token)) {
        return;
      }
      if (!result.ok) {
        if (result.error.status === 401) {
          expireSession();
          return;
        }
        dispatch({
          type: "revisionsFailed",
          scopeKey,
          token,
          error: result.error,
        });
        return;
      }
      dispatch({
        type: "revisionsSucceeded",
        scopeKey,
        token,
        revisions: result.data.revisions,
      });
    });
  }, [
    visible,
    state.revisions,
    revisionsGeneration,
    workspaceId,
    diagramId,
    userId,
    scopeKey,
    expireSession,
  ]);

  // Closing the overlay from the page clears `previewingRevisionId`; drop the
  // stale preview request/error state and return focus to the Decisions panel.
  useEffect(() => {
    const previous = previewingRef.current;
    previewingRef.current = previewingRevisionId;
    if (
      previous !== null &&
      previewingRevisionId === null &&
      state.preview?.revisionId === previous
    ) {
      dispatch({ type: "previewDismissed", scopeKey });
      headingRef.current?.focus();
    }
  }, [previewingRevisionId, scopeKey, state.preview?.revisionId]);

  /** One Refresh refreshes both the decisions list and the selector list. */
  function refresh(): void {
    if (state.listLoading || state.listRefreshing) {
      return;
    }
    const listToken = listGuardRef.current.next();
    dispatch({ type: "listRequested", scopeKey, token: listToken });
    void listDecisions(workspaceId, diagramId).then((result) => {
      if (!mountedRef.current || !listGuardRef.current.isCurrent(listToken)) {
        return;
      }
      if (!result.ok) {
        if (result.error.status === 401) {
          expireSession();
          return;
        }
        dispatch({
          type: "listFailed",
          scopeKey,
          token: listToken,
          error: result.error,
        });
        return;
      }
      dispatch({
        type: "listSucceeded",
        scopeKey,
        token: listToken,
        decisions: result.data.decisions,
      });
    });
    // The selector picks up revisions captured elsewhere since the panel
    // opened.
    const revisionsToken = revisionsGuardRef.current.next();
    dispatch({ type: "revisionsRequested", scopeKey, token: revisionsToken });
    void listRevisions(workspaceId, diagramId).then((result) => {
      if (
        !mountedRef.current ||
        !revisionsGuardRef.current.isCurrent(revisionsToken)
      ) {
        return;
      }
      if (!result.ok) {
        if (result.error.status === 401) {
          expireSession();
          return;
        }
        dispatch({
          type: "revisionsFailed",
          scopeKey,
          token: revisionsToken,
          error: result.error,
        });
        return;
      }
      dispatch({
        type: "revisionsSucceeded",
        scopeKey,
        token: revisionsToken,
        revisions: result.data.revisions,
      });
    });
  }

  const titleError = decisionTitleError(state.titleDraft);
  const explanationError = decisionExplanationError(state.explanationDraft);
  // Field errors appear once the user has typed in a field, not on the
  // untouched composer; the submit button already blocks invalid drafts.
  const showTitleError = titleError !== null && state.titleDraft.length > 0;
  const showExplanationError =
    explanationError !== null && state.explanationDraft.length > 0;
  const canCreate =
    !state.createPending && titleError === null && explanationError === null;

  function submitDecision(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (
      !canCreate ||
      titleError !== null ||
      explanationError !== null ||
      createPendingRef.current
    ) {
      return;
    }
    createPendingRef.current = true;
    const token = createGuardRef.current.next();
    dispatch({ type: "createStarted", scopeKey });
    void createDecision(workspaceId, diagramId, {
      title: state.titleDraft,
      explanation: state.explanationDraft,
      ...(state.revisionIdDraft === ""
        ? {}
        : { revisionId: state.revisionIdDraft }),
    }).then((result) => {
      if (
        !mountedRef.current ||
        scopeRef.current !== scopeKey ||
        !createGuardRef.current.isCurrent(token)
      ) {
        return;
      }
      if (!result.ok) {
        createPendingRef.current = false;
        if (result.error.status === 401) {
          expireSession();
          return;
        }
        // The reducer keeps all three drafts on failure so a rejected
        // revision link is never silently cleared.
        dispatch({
          type: "createFailed",
          scopeKey,
          message: decisionCreateErrorMessage(result.error),
        });
        return;
      }
      createPendingRef.current = false;
      dispatch({
        type: "createSucceeded",
        scopeKey,
        decision: result.data.decision,
      });
      // Re-read the full server-ordered list, which also covers the case
      // where the initial list never loaded.
      setListReloadGeneration((value) => value + 1);
    });
  }

  function openLinkedSnapshot(revisionId: string): void {
    // Re-opening the snapshot that is already shown is a no-op, matching the
    // History panel's cached-preview behavior.
    if (previewingRevisionId === revisionId) {
      return;
    }
    const token = previewGuardRef.current.next();
    dispatch({ type: "previewRequested", scopeKey, revisionId, token });
    // Close any older preview while the newly chosen detail loads; a failure
    // stays inline on its row with Retry.
    onPreviewChangeRef.current(null);
    void getRevision(workspaceId, diagramId, revisionId).then((result) => {
      if (!mountedRef.current || !previewGuardRef.current.isCurrent(token)) {
        return;
      }
      if (!result.ok) {
        if (result.error.status === 401) {
          expireSession();
          return;
        }
        dispatch({
          type: "previewFailed",
          scopeKey,
          revisionId,
          token,
          error: result.error,
        });
        return;
      }
      dispatch({
        type: "previewSucceeded",
        scopeKey,
        revisionId,
        token,
      });
      // The page overlays the existing read-only preview for this revision.
      onPreviewChangeRef.current(result.data.revision);
    });
  }

  const decisions = state.decisions;
  let listBody;
  if (decisions === null) {
    listBody =
      state.listError !== null ? (
        <FormAlert
          message={decisionsListErrorMessage(state.listError)}
          {...(isRetryableError(state.listError)
            ? {
                retryAction: () =>
                  setListReloadGeneration((value) => value + 1),
              }
            : {})}
        />
      ) : (
        <p
          role="status"
          aria-live="polite"
          className="text-helper text-text-secondary"
        >
          Loading decisions…
        </p>
      );
  } else if (decisions.length === 0) {
    listBody = (
      <p className="text-helper text-text-secondary">
        No decisions recorded yet. Use the form above to record the first one.
      </p>
    );
  } else {
    listBody = (
      <>
        {state.refreshError !== null ? (
          <p role="status" className="mb-2 text-helper text-warning">
            {decisionsListErrorMessage(state.refreshError)}
          </p>
        ) : null}
        <ul className="space-y-1.5">
          {decisions.map((decision) => {
            const linkedRevision = decision.revision;
            const previewing =
              linkedRevision !== null &&
              previewingRevisionId === linkedRevision.id;
            const loadingPreview =
              linkedRevision !== null &&
              state.previewLoading &&
              state.preview?.revisionId === linkedRevision.id;
            const rowPreviewError =
              linkedRevision !== null &&
              state.preview?.revisionId === linkedRevision.id
                ? state.previewError
                : null;
            return (
              <li
                key={decision.id}
                className={`rounded-control border px-2 py-1.5 ${
                  previewing
                    ? "border-accent bg-accent-soft"
                    : "border-border-subtle bg-surface-panel"
                }`}
              >
                <p className="break-words text-helper font-medium text-text-primary">
                  {decision.title}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-helper text-text-secondary">
                  {decision.explanation}
                </p>
                <p className="mt-0.5 text-helper text-text-secondary">
                  {decisionSummaryMeta(decision)}
                </p>
                {linkedRevision !== null ? (
                  <>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <button
                        type="button"
                        onClick={() => openLinkedSnapshot(linkedRevision.id)}
                        disabled={loadingPreview}
                        aria-label={`Open revision ${linkedRevision.name}`}
                        className="parley-link inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-helper"
                      >
                        {loadingPreview ? <Spinner /> : null}
                        <span>Open snapshot</span>
                      </button>
                      <span className="min-w-0 break-words text-helper text-text-secondary">
                        {decisionRevisionReferenceLabel(linkedRevision)}
                      </span>
                      {previewing ? (
                        <span className="shrink-0 rounded-control bg-surface-panel px-1 text-helper font-medium text-accent">
                          Open
                        </span>
                      ) : null}
                    </div>
                    {rowPreviewError !== null ? (
                      <div className="mt-1">
                        <FormAlert
                          message={revisionDetailErrorMessage(rowPreviewError)}
                          {...(isRetryableError(rowPreviewError)
                            ? {
                                retryAction: () =>
                                  openLinkedSnapshot(linkedRevision.id),
                              }
                            : {})}
                        />
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="mt-1 text-helper text-text-secondary">
                    No revision link
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </>
    );
  }

  return (
    <aside
      aria-labelledby="diagram-decisions-heading"
      onKeyDown={keepDeletionInInspector}
      className="flex min-h-0 max-h-[26rem] flex-col rounded-panel border border-border-subtle bg-surface-panel p-3 lg:max-h-none lg:flex-1"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="diagram-decisions-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-body font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          Decisions
        </h2>
        <button
          type="button"
          onClick={refresh}
          disabled={state.listLoading || state.listRefreshing}
          aria-label="Refresh decisions"
          className="parley-icon-button"
        >
          <RefreshCw
            className={`h-4 w-4${state.listRefreshing ? " animate-spin" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>

      <div className="mt-2 min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
        <form onSubmit={submitDecision} noValidate>
          <h3 className="text-helper font-semibold text-text-primary">
            Record a decision
          </h3>
          <label htmlFor="decision-title" className="parley-label text-helper">
            Title
          </label>
          <input
            id="decision-title"
            type="text"
            className="parley-input mt-1 h-8 py-1 text-helper"
            maxLength={decisionLimits.titleMaxLength}
            placeholder="e.g. Keep core router until the peering review"
            value={state.titleDraft}
            disabled={state.createPending}
            aria-invalid={showTitleError ? true : undefined}
            aria-describedby={
              showTitleError ? "decision-title-error" : undefined
            }
            onChange={(event) =>
              dispatch({
                type: "titleChanged",
                scopeKey,
                title: event.currentTarget.value,
              })
            }
          />
          <label
            htmlFor="decision-explanation"
            className="parley-label mt-2 block text-helper"
          >
            Explanation
          </label>
          <textarea
            id="decision-explanation"
            className="parley-input mt-1 h-auto min-h-14 resize-y py-1.5"
            maxLength={decisionLimits.explanationMaxLength}
            rows={2}
            placeholder="Why was this change made?"
            value={state.explanationDraft}
            disabled={state.createPending}
            aria-invalid={showExplanationError ? true : undefined}
            aria-describedby={
              showExplanationError ? "decision-explanation-error" : undefined
            }
            onChange={(event) =>
              dispatch({
                type: "explanationChanged",
                scopeKey,
                explanation: event.currentTarget.value,
              })
            }
          />
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="text-helper text-text-secondary">
              {state.titleDraft.length} / {decisionLimits.titleMaxLength}
            </span>
            <span className="text-helper text-text-secondary">
              {state.explanationDraft.length} /{" "}
              {decisionLimits.explanationMaxLength}
            </span>
          </div>
          <label
            htmlFor="decision-revision"
            className="parley-label mt-2 block text-helper"
          >
            Linked revision (optional)
          </label>
          {state.revisions === null ? (
            state.revisionsLoading ? (
              <p className="mt-1 text-helper text-text-secondary">
                Loading revisions…
              </p>
            ) : state.revisionsError !== null ? (
              <div className="mt-1">
                <p className="break-words text-helper text-warning">
                  Couldn't load saved revisions.{" "}
                  <button
                    type="button"
                    onClick={() => setRevisionsGeneration((value) => value + 1)}
                    className="parley-link text-helper"
                  >
                    Retry
                  </button>
                </p>
                <p className="mt-0.5 text-helper text-text-secondary">
                  You can still record the decision without a revision link.
                </p>
              </div>
            ) : null
          ) : (
            <select
              id="decision-revision"
              value={state.revisionIdDraft}
              disabled={state.createPending}
              className="parley-input mt-1 h-8 w-full min-w-0 py-1 text-helper"
              onChange={(event) =>
                dispatch({
                  type: "revisionSelectionChanged",
                  scopeKey,
                  revisionId: event.currentTarget.value,
                })
              }
            >
              <option value="">No revision link</option>
              {state.revisions.map((revision) => (
                <option key={revision.id} value={revision.id}>
                  {revisionOptionLabel(revision)}
                </option>
              ))}
            </select>
          )}
          <button
            type="submit"
            disabled={!canCreate}
            className="parley-button parley-button--primary parley-button--auto mt-2 h-8 px-3 text-helper"
          >
            {state.createPending ? <Spinner /> : null}
            <span>Record decision</span>
          </button>
          {state.createPending ? (
            <p
              role="status"
              aria-live="polite"
              className="mt-1 text-helper text-text-secondary"
            >
              Recording decision…
            </p>
          ) : null}
          {showTitleError ? (
            <p
              id="decision-title-error"
              role="alert"
              className="mt-1 break-words text-helper text-danger"
            >
              {titleError}
            </p>
          ) : null}
          {showExplanationError ? (
            <p
              id="decision-explanation-error"
              role="alert"
              className="mt-1 break-words text-helper text-danger"
            >
              {explanationError}
            </p>
          ) : null}
          {state.createError !== null ? (
            <p
              role="alert"
              className="mt-1 break-words text-helper text-danger"
            >
              {state.createError}
            </p>
          ) : null}
          {state.createdNotice !== null ? (
            <p
              role="status"
              className="mt-1 break-words text-helper font-medium text-success"
            >
              Recorded "{state.createdNotice.title}".
            </p>
          ) : null}
        </form>

        <div className="border-t border-border-subtle pt-2">
          <h3 className="text-helper font-semibold text-text-primary">
            Recorded decisions
          </h3>
          <div className="mt-1.5">{listBody}</div>
        </div>
      </div>
    </aside>
  );
}
