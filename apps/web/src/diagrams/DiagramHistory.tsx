import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type Ref,
} from "react";
import { RefreshCw } from "lucide-react";
import { revisionLimits, type DiagramRevisionDetail } from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import {
  createRevision,
  getRevision,
  listRevisions,
} from "../api/revisions.ts";
import { FormAlert } from "../components/FormAlert.tsx";
import { Spinner } from "../components/Spinner.tsx";
import { isRetryableError } from "../workspaces/presentation.ts";
import {
  createHistoryRequestGuard,
  historyCreateNameError,
  historyReducer,
  historyScopeKey,
  initialHistoryState,
  revisionSaveBlockedMessage,
} from "./history.ts";
import { keepDeletionInInspector } from "./properties.ts";
import type {
  RevisionComparison,
  RevisionElementDifference,
} from "./revisionComparison.ts";
import {
  revisionCompareErrorMessage,
  revisionCreateErrorMessage,
  revisionDetailErrorMessage,
  revisionHistoryListErrorMessage,
  revisionOptionLabel,
  revisionSummaryMeta,
  revisionVersionLabel,
} from "./revisionPresentation.ts";

/**
 * The diagram History panel (S9B): saved revision list, named snapshot
 * capture, read-only preview requests and deterministic Before → After
 * comparison. Every request is HTTP-only against the S9A revision routes;
 * nothing here touches the live editor, socket, live graph or presence.
 */
export function DiagramHistory({
  workspaceId,
  diagramId,
  userId,
  previewingRevisionId,
  pendingOperationCount,
  recoveryUnconfirmedCount,
  propertyDraftDirty,
  headingRef,
  onPreviewChange,
  onSessionExpired,
}: {
  workspaceId: string;
  diagramId: string;
  userId: string;
  previewingRevisionId: string | null;
  pendingOperationCount: number;
  recoveryUnconfirmedCount: number;
  propertyDraftDirty: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  onPreviewChange: (revision: DiagramRevisionDetail | null) => void;
  onSessionExpired: (expectedUserId: string) => void;
}) {
  const scopeKey = historyScopeKey(workspaceId, diagramId, userId);
  const [state, dispatch] = useReducer(
    historyReducer,
    scopeKey,
    initialHistoryState,
  );
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const mountedRef = useRef(true);
  const scopeRef = useRef(scopeKey);
  const createPendingRef = useRef(false);
  const listGuardRef = useRef(createHistoryRequestGuard());
  const createGuardRef = useRef(createHistoryRequestGuard());
  const previewGuardRef = useRef(createHistoryRequestGuard());
  const compareGuardRef = useRef(createHistoryRequestGuard());
  const notifiedPreviewRef = useRef(0);
  const previewingRef = useRef<string | null>(previewingRevisionId);
  const compareResultRef = useRef<HTMLDivElement>(null);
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
   * A 401 drops every cached revision and anything open, then routes through
   * the shared session-expiry flow for this account.
   */
  const expireSession = useCallback((): void => {
    createPendingRef.current = false;
    listGuardRef.current.invalidate();
    createGuardRef.current.invalidate();
    previewGuardRef.current.invalidate();
    compareGuardRef.current.invalidate();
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
    previewGuardRef.current.invalidate();
    compareGuardRef.current.invalidate();
    notifiedPreviewRef.current = 0;
    dispatch({ type: "scopeChanged", scopeKey });
    onPreviewChangeRef.current(null);
  }, [workspaceId, diagramId, userId, scopeKey]);

  useEffect(() => {
    const token = listGuardRef.current.next();
    dispatch({ type: "listRequested", scopeKey, token });
    const controller = new AbortController();
    void listRevisions(workspaceId, diagramId, controller.signal).then(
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
          revisions: result.data.revisions,
        });
      },
    );
    return () => {
      controller.abort();
    };
    // One list read per scope plus explicit retries/refreshes. Every response
    // is applied only while its scope and request generation are current.
  }, [
    workspaceId,
    diagramId,
    userId,
    scopeKey,
    reloadGeneration,
    expireSession,
  ]);

  // Opens a revision preview from the immutable detail cache, or requests the
  // saved document and opens it once it arrives. Changing the selection or
  // closing the previous preview never touches the live graph.
  useEffect(() => {
    const preview = state.preview;
    if (preview === null) {
      return;
    }
    const detail = state.details[preview.revisionId];
    if (detail === undefined) {
      return;
    }
    if (notifiedPreviewRef.current === preview.token) {
      return;
    }
    notifiedPreviewRef.current = preview.token;
    onPreviewChangeRef.current(detail);
  }, [state.preview, state.details]);

  // Closing the overlay from the page clears `previewingRevisionId`; drop the
  // stale preview request/error state. Focus return is routed by the editor
  // page so a hidden opener falls back to the selector or trigger instead.
  useEffect(() => {
    const previous = previewingRef.current;
    previewingRef.current = previewingRevisionId;
    if (
      previous !== null &&
      previewingRevisionId === null &&
      state.preview?.revisionId === previous
    ) {
      dispatch({ type: "previewDismissed", scopeKey });
    }
  }, [previewingRevisionId, scopeKey, state.preview?.revisionId]);

  // The result renders below the Compare button inside the scrolling History
  // panel. Scroll its top into view when a comparison completes so clicking
  // Compare always reveals the Before → After heading and counts instead of
  // appearing to do nothing below the fold.
  useEffect(() => {
    if (state.comparison === null) {
      return;
    }
    compareResultRef.current?.scrollIntoView({ block: "start" });
  }, [state.comparison]);

  function refreshRevisions(): void {
    if (state.listLoading || state.listRefreshing) {
      return;
    }
    const token = listGuardRef.current.next();
    dispatch({ type: "listRequested", scopeKey, token });
    void listRevisions(workspaceId, diagramId).then((result) => {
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
        revisions: result.data.revisions,
      });
    });
  }

  function openPreview(revisionId: string): void {
    const token = previewGuardRef.current.next();
    const cached = state.details[revisionId];
    dispatch({ type: "previewRequested", scopeKey, revisionId, token });
    if (cached !== undefined) {
      return;
    }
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
        revision: result.data.revision,
      });
    });
  }

  const nameError = historyCreateNameError(state.nameDraft);
  const blockedMessage = revisionSaveBlockedMessage({
    pendingOperations: pendingOperationCount,
    recoveryUnconfirmed: recoveryUnconfirmedCount,
    propertyDraftDirty,
  });
  const canSaveRevision =
    !state.createPending && nameError === null && blockedMessage === null;

  function submitRevision(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!canSaveRevision || createPendingRef.current) {
      return;
    }
    createPendingRef.current = true;
    const token = createGuardRef.current.next();
    dispatch({ type: "createStarted", scopeKey });
    void createRevision(workspaceId, diagramId, {
      name: state.nameDraft,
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
        dispatch({
          type: "createFailed",
          scopeKey,
          message: revisionCreateErrorMessage(result.error),
        });
        return;
      }
      createPendingRef.current = false;
      dispatch({
        type: "createSucceeded",
        scopeKey,
        revision: result.data.revision,
      });
      // If the initial list never loaded, the reducer keeps it unloaded
      // rather than showing only the new summary; request the full list.
      setReloadGeneration((value) => value + 1);
    });
  }

  function changeCompareSelection(
    side: "before" | "after",
    revisionId: string,
  ): void {
    compareGuardRef.current.invalidate();
    dispatch({
      type: "compareSelectionChanged",
      scopeKey,
      side,
      revisionId,
    });
  }

  async function loadCompareDetail(
    revisionId: string,
  ): Promise<
    | { ok: true; revision: DiagramRevisionDetail }
    | { ok: false; error: ApiError }
  > {
    const cached = state.details[revisionId];
    if (cached !== undefined) {
      return { ok: true, revision: cached };
    }
    const result = await getRevision(workspaceId, diagramId, revisionId);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    return { ok: true, revision: result.data.revision };
  }

  function startCompare(): void {
    const beforeId = state.beforeId;
    const afterId = state.afterId;
    if (
      beforeId === "" ||
      afterId === "" ||
      beforeId === afterId ||
      state.compareLoading
    ) {
      return;
    }
    const token = compareGuardRef.current.next();
    dispatch({
      type: "compareStarted",
      scopeKey,
      beforeId,
      afterId,
      token,
    });
    void Promise.all([
      loadCompareDetail(beforeId),
      loadCompareDetail(afterId),
    ]).then(([beforeResult, afterResult]) => {
      if (!mountedRef.current || !compareGuardRef.current.isCurrent(token)) {
        return;
      }
      if (!beforeResult.ok || !afterResult.ok) {
        const error = !beforeResult.ok
          ? beforeResult.error
          : !afterResult.ok
            ? afterResult.error
            : null;
        if (error === null) {
          return;
        }
        if (error.status === 401) {
          expireSession();
          return;
        }
        dispatch({ type: "compareFailed", scopeKey, token, error });
        return;
      }
      dispatch({
        type: "compareSucceeded",
        scopeKey,
        token,
        before: beforeResult.revision,
        after: afterResult.revision,
      });
    });
  }

  const revisions = state.revisions;
  let listBody;
  if (revisions === null) {
    listBody =
      state.listError !== null ? (
        <FormAlert
          message={revisionHistoryListErrorMessage(state.listError)}
          {...(isRetryableError(state.listError)
            ? {
                retryAction: () => setReloadGeneration((value) => value + 1),
              }
            : {})}
        />
      ) : (
        <p
          role="status"
          aria-live="polite"
          className="text-helper text-text-secondary"
        >
          Loading revisions…
        </p>
      );
  } else if (revisions.length === 0) {
    listBody = (
      <p className="text-helper text-text-secondary">
        No saved revisions yet. Save a named revision to capture the current
        diagram.
      </p>
    );
  } else {
    listBody = (
      <>
        {state.refreshError !== null ? (
          <FormAlert
            message={revisionHistoryListErrorMessage(state.refreshError)}
            {...(isRetryableError(state.refreshError)
              ? { retryAction: refreshRevisions }
              : {})}
          />
        ) : null}
        <ul className="space-y-1.5">
          {revisions.map((revision) => {
            const previewing = previewingRevisionId === revision.id;
            const loadingPreview =
              state.previewLoading && state.preview?.revisionId === revision.id;
            const rowPreviewError =
              state.preview?.revisionId === revision.id
                ? state.previewError
                : null;
            return (
              <li
                key={revision.id}
                className={`rounded-control border px-2 py-1.5 ${
                  previewing
                    ? "border-accent bg-accent-soft"
                    : "border-border-subtle bg-surface-panel"
                }`}
              >
                <p className="break-words text-helper font-medium text-text-primary">
                  {revision.name}
                </p>
                <p className="mt-0.5 break-words text-helper text-text-secondary">
                  {revisionSummaryMeta(revision)}
                </p>
                <div className="mt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openPreview(revision.id)}
                    disabled={loadingPreview}
                    aria-label={`Preview revision ${revision.name}`}
                    className="parley-link inline-flex items-center gap-1 text-helper"
                  >
                    {loadingPreview ? <Spinner /> : null}
                    <span>Preview</span>
                  </button>
                  {previewing ? (
                    <span className="rounded-control bg-surface-panel px-1 text-helper font-medium text-accent">
                      Open
                    </span>
                  ) : null}
                </div>
                {rowPreviewError !== null ? (
                  <div className="mt-1">
                    <FormAlert
                      message={revisionDetailErrorMessage(rowPreviewError)}
                      {...(isRetryableError(rowPreviewError)
                        ? { retryAction: () => openPreview(revision.id) }
                        : {})}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </>
    );
  }

  const compareAvailable = revisions !== null && revisions.length >= 2;
  const canCompare =
    state.beforeId !== "" &&
    state.afterId !== "" &&
    state.beforeId !== state.afterId &&
    !state.compareLoading;
  const compareRequest = state.compareRequest;
  const beforeDetail =
    compareRequest !== null
      ? state.details[compareRequest.beforeId]
      : undefined;
  const afterDetail =
    compareRequest !== null ? state.details[compareRequest.afterId] : undefined;

  return (
    <aside
      aria-labelledby="diagram-history-heading"
      onKeyDown={keepDeletionInInspector}
      className="flex min-w-0 flex-col"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="diagram-history-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-body font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          Revision history
        </h2>
        <button
          type="button"
          onClick={refreshRevisions}
          disabled={state.listLoading || state.listRefreshing}
          aria-label="Refresh revisions"
          className="parley-icon-button"
        >
          <RefreshCw
            className={`h-4 w-4${state.listRefreshing ? " animate-spin" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>

      <div className="mt-2 space-y-3 pr-0.5">
        <form onSubmit={submitRevision} noValidate>
          <label htmlFor="revision-name" className="parley-label text-helper">
            Save a named revision
          </label>
          <input
            id="revision-name"
            type="text"
            className="parley-input mt-1 h-8 py-1 text-helper"
            maxLength={revisionLimits.nameMaxLength}
            placeholder="e.g. Before firewall change"
            value={state.nameDraft}
            disabled={state.createPending}
            aria-invalid={state.createError !== null ? true : undefined}
            aria-describedby={
              state.createError !== null
                ? "revision-name-error"
                : blockedMessage !== null
                  ? "revision-save-blocked"
                  : undefined
            }
            onChange={(event) =>
              dispatch({
                type: "nameChanged",
                scopeKey,
                name: event.currentTarget.value,
              })
            }
          />
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="text-helper text-text-secondary">
              {state.nameDraft.length} / {revisionLimits.nameMaxLength}
            </span>
            <button
              type="submit"
              disabled={!canSaveRevision}
              className="parley-button parley-button--primary parley-button--auto h-8 px-3 text-helper"
            >
              {/* Both labels size the same grid cell. */}
              <span className="grid whitespace-nowrap">
                <span
                  className={`col-start-1 row-start-1${state.createPending ? " invisible" : ""}`}
                >
                  Save revision
                </span>
                <span
                  className={`col-start-1 row-start-1${state.createPending ? "" : " invisible"}`}
                >
                  Saving…
                </span>
              </span>
            </button>
          </div>
          {blockedMessage !== null ? (
            <p
              id="revision-save-blocked"
              role="status"
              className="mt-1 break-words text-helper text-warning"
            >
              {blockedMessage}
            </p>
          ) : null}
          <p role="status" className="sr-only">
            {state.createPending ? "Saving revision…" : ""}
          </p>
          {state.createError !== null ? (
            <p
              id="revision-name-error"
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
              Saved "{state.createdNotice.name}" at version{" "}
              {state.createdNotice.sourceVersion}.
            </p>
          ) : null}
        </form>

        <div className="border-t border-border-subtle pt-2">
          <h3 className="text-helper font-semibold text-text-primary">
            Saved revisions
          </h3>
          <div className="mt-1.5">{listBody}</div>
        </div>

        <div className="border-t border-border-subtle pt-2">
          <h3 className="text-helper font-semibold text-text-primary">
            Compare revisions
          </h3>
          {!compareAvailable ? (
            <p className="mt-1 text-helper text-text-secondary">
              Save at least two revisions to compare them.
            </p>
          ) : (
            <>
              <label
                htmlFor="revision-compare-before"
                className="parley-label mt-2 block text-helper"
              >
                Before
              </label>
              <select
                id="revision-compare-before"
                value={state.beforeId}
                onChange={(event) =>
                  changeCompareSelection("before", event.currentTarget.value)
                }
                className="parley-input mt-1 h-8 w-full min-w-0 py-1 text-helper"
              >
                <option value="">Choose a revision</option>
                {revisions.map((revision) => (
                  <option
                    key={revision.id}
                    value={revision.id}
                    disabled={revision.id === state.afterId}
                  >
                    {revisionOptionLabel(revision)}
                  </option>
                ))}
              </select>
              <label
                htmlFor="revision-compare-after"
                className="parley-label mt-2 block text-helper"
              >
                After
              </label>
              <select
                id="revision-compare-after"
                value={state.afterId}
                onChange={(event) =>
                  changeCompareSelection("after", event.currentTarget.value)
                }
                className="parley-input mt-1 h-8 w-full min-w-0 py-1 text-helper"
              >
                <option value="">Choose a revision</option>
                {revisions.map((revision) => (
                  <option
                    key={revision.id}
                    value={revision.id}
                    disabled={revision.id === state.beforeId}
                  >
                    {revisionOptionLabel(revision)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={startCompare}
                disabled={!canCompare}
                className="parley-button parley-button--secondary parley-button--auto mt-2 h-8 px-3 text-helper"
              >
                {state.compareLoading ? <Spinner /> : null}
                <span>Compare</span>
              </button>
              {state.compareLoading ? (
                <p
                  role="status"
                  aria-live="polite"
                  className="mt-1 text-helper text-text-secondary"
                >
                  Loading revisions to compare…
                </p>
              ) : null}
              {state.compareError !== null ? (
                <div className="mt-2">
                  <FormAlert
                    message={revisionCompareErrorMessage(state.compareError)}
                    {...(isRetryableError(state.compareError)
                      ? { retryAction: startCompare }
                      : {})}
                  />
                </div>
              ) : null}
              {state.comparison !== null &&
              compareRequest !== null &&
              beforeDetail !== undefined &&
              afterDetail !== undefined ? (
                <div ref={compareResultRef}>
                  <RevisionComparisonView
                    comparison={state.comparison}
                    before={beforeDetail}
                    after={afterDetail}
                  />
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

function RevisionComparisonView({
  comparison,
  before,
  after,
}: {
  comparison: RevisionComparison;
  before: DiagramRevisionDetail;
  after: DiagramRevisionDetail;
}) {
  return (
    <div
      role="region"
      aria-label="Revision comparison result"
      aria-live="polite"
      className="mt-3 min-w-0"
    >
      <h4 className="text-helper font-semibold text-text-primary">
        Before → After
      </h4>
      <p className="mt-1 break-words text-helper text-text-secondary">
        <span className="font-medium text-text-primary">Before:</span>{" "}
        {before.name} ({revisionVersionLabel(before.sourceVersion)})
      </p>
      <p className="mt-0.5 break-words text-helper text-text-secondary">
        <span className="font-medium text-text-primary">After:</span>{" "}
        {after.name} ({revisionVersionLabel(after.sourceVersion)})
      </p>
      {comparison.identical ? (
        <p role="status" className="mt-2 text-helper text-text-secondary">
          No element differences between these revisions.
        </p>
      ) : (
        <>
          <ul
            aria-label="Change counts"
            className="mt-2 flex flex-wrap gap-1.5"
          >
            <li className="rounded-control bg-success-soft px-1.5 py-0.5 text-helper font-medium text-success">
              Added {comparison.counts.added}
            </li>
            <li className="rounded-control bg-danger-soft px-1.5 py-0.5 text-helper font-medium text-danger">
              Removed {comparison.counts.removed}
            </li>
            <li className="rounded-control bg-warning-soft px-1.5 py-0.5 text-helper font-medium text-warning">
              Changed {comparison.counts.changed}
            </li>
          </ul>
          {comparison.added.length > 0 ? (
            <ElementDifferenceGroup title="Added" items={comparison.added} />
          ) : null}
          {comparison.removed.length > 0 ? (
            <ElementDifferenceGroup
              title="Removed"
              items={comparison.removed}
            />
          ) : null}
          {comparison.changed.length > 0 ? (
            <ChangedDifferenceGroup items={comparison.changed} />
          ) : null}
        </>
      )}
    </div>
  );
}

function ElementIdentity({ element }: { element: RevisionElementDifference }) {
  return (
    <span className="min-w-0">
      <span className="block break-words text-helper font-medium text-text-primary">
        {element.name}
      </span>
      <span className="block break-all text-helper text-text-secondary">
        {element.kind === "node" ? "Node" : "Connection"} · {element.id}
      </span>
    </span>
  );
}

function ElementDifferenceGroup({
  title,
  items,
}: {
  title: string;
  items: RevisionElementDifference[];
}) {
  return (
    <div className="mt-2">
      <h5 className="text-helper font-semibold text-text-primary">
        {title} ({items.length})
      </h5>
      <ul className="mt-1 space-y-1">
        {items.map((item) => (
          <li
            key={`${item.kind}:${item.id}`}
            className="rounded-control border border-border-subtle px-2 py-1"
          >
            <ElementIdentity element={item} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChangedDifferenceGroup({
  items,
}: {
  items: RevisionElementDifference[];
}) {
  return (
    <div className="mt-2">
      <h5 className="text-helper font-semibold text-text-primary">
        Changed ({items.length})
      </h5>
      <ul className="mt-1 space-y-1.5">
        {items.map((item) => (
          <li
            key={`${item.kind}:${item.id}`}
            className="rounded-control border border-border-subtle px-2 py-1"
          >
            <ElementIdentity element={item} />
            <dl className="mt-1 space-y-0.5">
              {item.fields.map((field) => (
                <div key={field.field} className="text-helper">
                  <dt className="inline font-medium text-text-primary">
                    {field.label}:{" "}
                  </dt>
                  <dd className="inline break-words text-text-secondary">
                    <span>{field.before}</span>{" "}
                    <span aria-hidden="true">→</span>
                    <span className="sr-only"> changed to </span>{" "}
                    <span className="text-text-primary">{field.after}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
