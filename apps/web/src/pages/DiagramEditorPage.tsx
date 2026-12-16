import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { AlertTriangle, ArrowLeft, Save, Trash2 } from "lucide-react";
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  diagramLimits,
  type DiagramDetail,
  type DiagramDocument,
  type WorkspaceSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { FormAlert } from "../components/FormAlert.tsx";
import { Spinner } from "../components/Spinner.tsx";
import { DiagramProperties } from "../diagrams/DiagramProperties.tsx";
import { ParleyCanvasNode } from "../diagrams/ParleyCanvasNode.tsx";
import {
  createEdgeId,
  createNodeId,
  documentValidationMessage,
  documentsEqual,
  removeElements,
  toDocument,
  toFlow,
  type FlowDiagram,
  type ParleyEdge,
  type ParleyNode,
} from "../diagrams/document.ts";
import {
  conflictRefetchFailureMessage,
  isConflictError,
  isSaveRetryable,
  saveFailureMessage,
} from "../diagrams/presentation.ts";
import {
  diagramSelection,
  editDiagramProperty,
  type PropertyEdit,
  type PropertyTarget,
} from "../diagrams/properties.ts";
import {
  appendStencil,
  stencilLimitReached,
  stencilPlacement,
  stencils,
} from "../diagrams/stencils.ts";
import { useRouter, matchRoute, type RoutePath } from "../router.tsx";
import {
  diagramErrorMessage,
  formatWorkspaceUpdatedAt,
  isRetryableError,
  workspaceErrorMessage,
} from "../workspaces/presentation.ts";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";

const nodeTypes: NodeTypes = { parley: ParleyCanvasNode };

type LoadState =
  | { status: "loading" }
  | { status: "ready" }
  | {
      status: "error";
      source: "diagram" | "workspace";
      error: ApiError;
    };

type ConflictState = {
  latest: DiagramDetail | null;
  refetchStatus: "loading" | "ready" | "error";
  refetchError: ApiError | null;
  dismissed: boolean;
};

type ConfirmAction = "exit" | "reload" | null;

function saveErrorDetail(error: ApiError): string {
  const base = saveFailureMessage(error);
  const firstFieldError = error.fieldErrors
    ? Object.values(error.fieldErrors)[0]
    : undefined;
  return firstFieldError ? `${base} ${firstFieldError}` : base;
}

/**
 * The diagram editor. It loads the authoritative stored document before
 * enabling edits, keeps all React Flow-only state local, and saves only the
 * exact v1 document explicitly through the S3A PUT contract.
 */
export function DiagramEditorPage({
  workspaceId,
  diagramId,
}: {
  workspaceId: string;
  diagramId: string;
}) {
  const { navigate, route, setNavigationGuard } = useRouter();
  const { getWorkspace, getDiagram, saveDiagram } = useWorkspaces();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const propertiesHeadingRef = useRef<HTMLHeadingElement>(null);
  const propertyLabelRef = useRef<HTMLTextAreaElement>(null);
  const activeRef = useRef(false);
  const savingRef = useRef(false);
  const saveAbortRef = useRef<AbortController | null>(null);
  const conflictAbortRef = useRef<AbortController | null>(null);

  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [diagramName, setDiagramName] = useState("");
  const [diagramUpdatedAt, setDiagramUpdatedAt] = useState("");
  const [baseline, setBaseline] = useState<DiagramDocument | null>(null);
  const [draft, setDraft] = useState<FlowDiagram>({ nodes: [], edges: [] });
  const { nodes, edges } = draft;
  const [flow, setFlow] = useState<ReactFlowInstance<
    ParleyNode,
    ParleyEdge
  > | null>(null);
  const [placementError, setPlacementError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<ApiError | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [pendingExitPath, setPendingExitPath] = useState<RoutePath | null>(
    null,
  );

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      saveAbortRef.current?.abort();
      conflictAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoadState({ status: "loading" });
    setWorkspace(null);
    setDiagramName("");
    setDiagramUpdatedAt("");
    setBaseline(null);
    setDraft({ nodes: [], edges: [] });
    setSaving(false);
    savingRef.current = false;
    setSaveError(null);
    setConflict(null);
    setConfirmAction(null);
    setPendingExitPath(null);

    void Promise.all([
      getDiagram(workspaceId, diagramId, controller.signal),
      getWorkspace(workspaceId, controller.signal),
    ]).then(([diagramResult, workspaceResult]) => {
      if (!active) {
        return;
      }
      if (!diagramResult.ok) {
        if (diagramResult.error.status === 401) {
          return;
        }
        setLoadState({
          status: "error",
          source: "diagram",
          error: diagramResult.error,
        });
        return;
      }
      if (!workspaceResult.ok) {
        if (workspaceResult.error.status === 401) {
          return;
        }
        setLoadState({
          status: "error",
          source: "workspace",
          error: workspaceResult.error,
        });
        return;
      }

      const diagram = diagramResult.data;
      const flowDiagram = toFlow(diagram.document);
      setWorkspace(workspaceResult.data);
      setDiagramName(diagram.name);
      setDiagramUpdatedAt(diagram.updatedAt);
      setBaseline(diagram.document);
      setDraft(flowDiagram);
      setLoadState({ status: "ready" });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [getDiagram, getWorkspace, reloadGeneration, workspaceId, diagramId]);

  useEffect(() => {
    if (loadState.status === "ready") {
      headingRef.current?.focus();
    }
  }, [loadState.status]);

  const draftDocument = useMemo(
    () =>
      baseline === null ? null : toDocument(nodes, edges, baseline.version),
    [nodes, edges, baseline],
  );
  const isDirty =
    baseline !== null &&
    draftDocument !== null &&
    !documentsEqual(draftDocument, baseline);
  const hasPendingWork = isDirty || saving;
  const selection = useMemo(() => diagramSelection(draft), [draft]);

  useEffect(() => {
    if (!hasPendingWork) {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasPendingWork]);

  useEffect(() => {
    if (!hasPendingWork) {
      setNavigationGuard(null);
      return;
    }
    const guard = (nextPathname: string): boolean => {
      const nextRoute = matchRoute(nextPathname);
      if (nextRoute.kind !== "not-found" && nextRoute.path === route.path) {
        return true;
      }
      if (nextRoute.kind === "not-found") {
        // Unknown history targets use the current workspace as the safe exit
        // destination after confirmation, never a stale cancelled target.
        setPendingExitPath(null);
      } else {
        setPendingExitPath(nextRoute.path);
      }
      setConfirmAction("exit");
      return false;
    };
    setNavigationGuard(guard);
    return () => setNavigationGuard(null);
  }, [hasPendingWork, route.path, setNavigationGuard]);

  function requestExit(pathname: string): void {
    const matched = matchRoute(pathname);
    if (matched.kind === "not-found") {
      // Only known internal routes are eligible for the discard dialog; an
      // unknown path is left to the router's normal not-found handling.
      return;
    }
    const target = matched.path;
    if (hasPendingWork) {
      setPendingExitPath(target);
      setConfirmAction("exit");
      return;
    }
    navigate(target);
  }

  useEffect(() => {
    if (!hasPendingWork) {
      return;
    }
    // Guard every in-app workspace link in the shell, not only this page's back
    // link, while meaningful edits are pending. Page unload is covered by the
    // beforeunload listener above.
    function onAnchorClick(event: Event): void {
      if (!(event instanceof globalThis.MouseEvent)) {
        return;
      }
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const anchor = target.closest("a");
      if (!(anchor instanceof HTMLAnchorElement)) {
        return;
      }
      if (anchor.target !== "" || anchor.hasAttribute("download")) {
        return;
      }
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) {
        return;
      }
      if (
        !url.pathname.startsWith("/workspaces") ||
        url.pathname === window.location.pathname
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      requestExit(url.pathname);
    }
    document.addEventListener("click", onAnchorClick, true);
    return () => document.removeEventListener("click", onAnchorClick, true);
  }, [hasPendingWork, navigate]);

  async function refetchLatest(): Promise<void> {
    conflictAbortRef.current?.abort();
    const controller = new AbortController();
    conflictAbortRef.current = controller;
    setConflict((current) =>
      current
        ? {
            ...current,
            refetchStatus: "loading",
            refetchError: null,
          }
        : current,
    );

    const result = await getDiagram(workspaceId, diagramId, controller.signal);
    if (!activeRef.current) {
      return;
    }
    if (!result.ok) {
      if (result.error.status === 401) {
        return;
      }
      setConflict((current) =>
        current
          ? {
              ...current,
              refetchStatus: "error",
              refetchError: result.error,
            }
          : current,
      );
      return;
    }

    setConflict((current) =>
      current
        ? {
            ...current,
            latest: result.data,
            refetchStatus: "ready",
            refetchError: null,
          }
        : current,
    );
  }

  async function handleSave(): Promise<void> {
    if (
      baseline === null ||
      draftDocument === null ||
      savingRef.current ||
      conflict !== null ||
      !isDirty
    ) {
      return;
    }

    const validation = documentValidationMessage(draftDocument);
    if (validation !== null) {
      setSaveError({
        status: 400,
        code: "CLIENT_VALIDATION",
        message: validation,
      });
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    const controller = new AbortController();
    saveAbortRef.current = controller;

    try {
      const result = await saveDiagram(
        workspaceId,
        diagramId,
        draftDocument,
        controller.signal,
      );
      if (!activeRef.current) {
        return;
      }
      if (!result.ok) {
        if (result.error.status === 401) {
          return;
        }
        if (isConflictError(result.error)) {
          setConflict({
            latest: null,
            refetchStatus: "loading",
            refetchError: null,
            dismissed: false,
          });
          void refetchLatest();
          return;
        }
        setSaveError(result.error);
        return;
      }

      const committed = result.data;
      const flowDiagram = toFlow(committed.document);
      setBaseline(committed.document);
      setDiagramName(committed.name);
      setDiagramUpdatedAt(committed.updatedAt);
      setDraft(flowDiagram);
      setSaveError(null);
      setConflict(null);
    } finally {
      savingRef.current = false;
      saveAbortRef.current = null;
      if (activeRef.current) {
        setSaving(false);
      }
    }
  }

  function handleNodesChange(changes: NodeChange<ParleyNode>[]): void {
    if (savingRef.current) {
      return;
    }
    const removedNodeIds = new Set<string>();
    for (const change of changes) {
      if (change.type === "remove") {
        removedNodeIds.add(change.id);
      }
    }
    // React Flow can emit node removal and connected-edge removal separately.
    setDraft((current) => ({
      nodes: applyNodeChanges(changes, current.nodes),
      edges: removedNodeIds.size
        ? current.edges.filter(
            (edge) =>
              !removedNodeIds.has(edge.source) &&
              !removedNodeIds.has(edge.target),
          )
        : current.edges,
    }));
  }

  function handleEdgesChange(changes: EdgeChange<ParleyEdge>[]): void {
    if (savingRef.current) {
      return;
    }
    setDraft((current) => ({
      ...current,
      edges: applyEdgeChanges(changes, current.edges),
    }));
  }

  function handleConnect(connection: Connection): void {
    if (savingRef.current) {
      return;
    }
    const edge: ParleyEdge = {
      id: createEdgeId(),
      source: connection.source,
      target: connection.target,
    };
    setDraft((current) => ({
      ...current,
      edges: addEdge(edge, current.edges),
    }));
  }

  function handleAddStencil(
    stencil: (typeof stencils)[keyof typeof stencils],
  ): void {
    const canvas = canvasRef.current;
    if (
      savingRef.current ||
      !flow?.viewportInitialized ||
      !canvas ||
      stencilLimitReached(nodes.length)
    ) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const position = stencilPlacement(
      {
        left: rect.left + canvas.clientLeft,
        top: rect.top + canvas.clientTop,
        width: canvas.clientWidth,
        height: canvas.clientHeight,
      },
      flow.getZoom(),
      nodes.length,
      flow.screenToFlowPosition,
    );
    setPlacementError(position === null);
    if (position !== null) {
      const id = createNodeId();
      setDraft((current) => ({
        ...current,
        nodes: appendStencil(current.nodes, stencil, position, id),
      }));
    }
  }

  function handleDeleteSelected(): void {
    if (savingRef.current) {
      return;
    }
    const nodeIds = new Set(
      nodes.filter((node) => node.selected).map((node) => node.id),
    );
    const edgeIds = new Set(
      edges.filter((edge) => edge.selected).map((edge) => edge.id),
    );
    if (nodeIds.size === 0 && edgeIds.size === 0) {
      return;
    }
    setDraft((current) =>
      removeElements(current.nodes, current.edges, nodeIds, edgeIds),
    );
  }

  function handlePropertyEdit(
    target: PropertyTarget,
    edit: PropertyEdit,
  ): void {
    if (!savingRef.current) {
      setDraft((current) => editDiagramProperty(current, target, edit));
    }
  }

  function focusProperties(): void {
    const label = propertyLabelRef.current;
    if (!savingRef.current && label) {
      label.focus();
      const end = label.value.length;
      label.setSelectionRange(end, end);
    } else {
      propertiesHeadingRef.current?.focus();
    }
  }

  function handleBackClick(event: MouseEvent<HTMLAnchorElement>): void {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    requestExit(`/workspaces/${workspaceId}`);
  }

  function handleConfirmAction(): void {
    if (confirmAction === "exit") {
      const target: RoutePath = pendingExitPath ?? `/workspaces/${workspaceId}`;
      setPendingExitPath(null);
      setConfirmAction(null);
      navigate(target);
      return;
    }
    if (confirmAction === "reload") {
      const latest = conflict?.latest;
      if (!latest) {
        setConfirmAction(null);
        return;
      }
      const flowDiagram = toFlow(latest.document);
      setBaseline(latest.document);
      setDiagramName(latest.name);
      setDiagramUpdatedAt(latest.updatedAt);
      setDraft(flowDiagram);
      setConflict(null);
      setSaveError(null);
      setConfirmAction(null);
      setPendingExitPath(null);
    }
  }

  const backToWorkspaces = (
    <a
      href="/workspaces"
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        navigate("/workspaces");
      }}
      className="inline-flex items-center gap-2 text-body text-text-secondary hover:text-text-primary"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>Back to workspaces</span>
    </a>
  );

  if (loadState.status === "loading") {
    return (
      <section>
        {backToWorkspaces}
        <div
          className="mt-8 flex items-center gap-3 text-body text-text-secondary"
          role="status"
          aria-live="polite"
        >
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-border-control border-t-accent" />
          <span>Loading diagram…</span>
        </div>
      </section>
    );
  }

  if (loadState.status === "error") {
    if (loadState.error.status === 401) {
      return null;
    }
    const message =
      loadState.source === "diagram"
        ? diagramErrorMessage(loadState.error)
        : workspaceErrorMessage(loadState.error);
    return (
      <section aria-labelledby="diagram-heading">
        {backToWorkspaces}
        <div className="mt-8">
          <h1
            id="diagram-heading"
            tabIndex={-1}
            className="text-page text-text-primary"
          >
            Diagram unavailable
          </h1>
          <div className="mt-4">
            <FormAlert
              message={message}
              {...(isRetryableError(loadState.error)
                ? {
                    retryAction: () =>
                      setReloadGeneration((value) => value + 1),
                  }
                : {})}
            />
          </div>
          {loadState.error.status === 400 || loadState.error.status === 404 ? (
            <p className="mt-6 max-w-[560px] text-body text-text-secondary">
              If you were removed from a workspace or followed an outdated link,
              return to your workspaces to continue.
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  if (workspace === null || baseline === null) {
    return null;
  }

  const statusText = saving
    ? "Saving…"
    : conflict !== null
      ? "Not saved — diagram changed"
      : saveError !== null
        ? "Not saved"
        : isDirty
          ? "Unsaved changes"
          : "Saved";
  const statusClass = saving
    ? "text-warning"
    : conflict !== null || isDirty || saveError !== null
      ? saveError !== null && conflict === null
        ? "text-danger"
        : "text-warning"
      : "text-success";
  const editingLocked = saving;
  const atNodeLimit = stencilLimitReached(nodes.length);
  const canSave = isDirty && !saving && conflict === null;
  const confirmDescription =
    confirmAction === "reload" && conflict?.latest
      ? `Discard your unsaved changes and load version ${conflict.latest.version}?`
      : "Your changes to this diagram have not been saved. Leaving now discards them.";
  const confirmTitle =
    confirmAction === "reload"
      ? "Load the latest version?"
      : "Discard unsaved changes?";
  const confirmLabel =
    confirmAction === "reload" ? "Discard and load" : "Discard and leave";

  return (
    <section
      aria-labelledby="diagram-editor-heading"
      className="flex min-h-[70vh] flex-col lg:h-full lg:min-h-0"
    >
      <div className="flex flex-col gap-3 border-b border-border-subtle pb-4 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <a
            href={`/workspaces/${workspaceId}`}
            onClick={handleBackClick}
            className="inline-flex items-center gap-2 text-body text-text-secondary hover:text-text-primary"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="break-words">Back to {workspace.name}</span>
          </a>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1
              id="diagram-editor-heading"
              ref={headingRef}
              tabIndex={-1}
              className="min-w-0 break-words text-section text-text-primary"
            >
              {diagramName}
            </h1>
            <p className="text-helper text-text-secondary">
              Version {baseline.version}
              {diagramUpdatedAt
                ? ` · Updated ${formatWorkspaceUpdatedAt(diagramUpdatedAt)}`
                : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDeleteSelected}
            disabled={editingLocked || selection.kind === "none"}
            className="parley-button parley-button--secondary parley-button--auto"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>Delete selected</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!canSave}
            aria-describedby="diagram-save-status"
            className="parley-button parley-button--primary parley-button--auto"
          >
            {saving ? (
              <Spinner />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Save</span>
          </button>
          <div className="flex items-center gap-2">
            <p
              id="diagram-save-status"
              role="status"
              aria-live="polite"
              aria-busy={saving}
              className={`text-helper font-medium ${statusClass}`}
            >
              {statusText}
            </p>
            {conflict?.dismissed ? (
              <button
                type="button"
                onClick={() =>
                  setConflict((current) =>
                    current ? { ...current, dismissed: false } : current,
                  )
                }
                className="parley-link text-helper"
              >
                Review conflict
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {conflict !== null && !conflict.dismissed ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-control border border-warning/30 bg-warning-soft px-3 py-2 text-body text-warning"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="font-medium">This diagram changed elsewhere.</p>
            <p className="mt-1">
              Your changes are still here. They were not saved.
            </p>
            {conflict.refetchStatus === "loading" ? (
              <p className="mt-1">Checking the latest version…</p>
            ) : null}
            {conflict.refetchStatus === "ready" && conflict.latest ? (
              <p className="mt-1">
                The server is now at version {conflict.latest.version}. Loading
                it discards your current draft.
              </p>
            ) : null}
            {conflict.refetchStatus === "error" && conflict.refetchError ? (
              <p className="mt-1">
                {conflictRefetchFailureMessage(conflict.refetchError)}
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {conflict.refetchStatus === "error" ? (
                <button
                  type="button"
                  onClick={() => void refetchLatest()}
                  className="parley-button parley-button--secondary parley-button--auto"
                >
                  Try loading latest
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmAction("reload")}
                  disabled={conflict.latest === null}
                  className="parley-button parley-button--secondary parley-button--auto"
                >
                  Load latest version
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setConflict((current) =>
                    current ? { ...current, dismissed: true } : current,
                  )
                }
                className="parley-button parley-button--secondary parley-button--auto"
              >
                Keep editing
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {saveError !== null && conflict === null ? (
        <div className="mt-3">
          <FormAlert
            message={saveErrorDetail(saveError)}
            {...(isSaveRetryable(saveError)
              ? { retryAction: () => void handleSave() }
              : {})}
          />
        </div>
      ) : null}

      <div className="mt-3">
        <div
          role="group"
          aria-label="Add diagram elements"
          className="flex flex-wrap items-center gap-1.5"
        >
          {Object.values(stencils).map((stencil) => (
            <button
              key={stencil.name}
              type="button"
              aria-label={`Add ${stencil.name}`}
              onClick={() => handleAddStencil(stencil)}
              disabled={
                editingLocked || !flow?.viewportInitialized || atNodeLimit
              }
              className="inline-flex min-h-8 items-center gap-1.5 rounded-control border border-border-subtle bg-surface-panel px-2 text-helper font-medium text-text-primary enabled:hover:border-border-control enabled:hover:bg-surface-muted disabled:opacity-50"
            >
              <stencil.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {stencil.name}
            </button>
          ))}
        </div>
        <div role="status" className="text-helper text-text-secondary">
          {atNodeLimit ? (
            <p className="mt-2">
              This diagram has reached the {diagramLimits.maxNodes}-element
              limit. Delete an element to add another.
            </p>
          ) : placementError ? (
            <p className="mt-2">
              Pan back toward the diagram or use Fit view before adding another
              element.
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-3 grid min-w-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="flex min-w-0 flex-col">
          <div
            ref={canvasRef}
            role="group"
            aria-label="Canvas editing area"
            aria-describedby="diagram-canvas-help"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "F2") {
                event.preventDefault();
                focusProperties();
              }
            }}
            className="relative min-h-[480px] flex-1 overflow-hidden rounded-panel border border-border-subtle bg-surface-app focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ReactFlow<ParleyNode, ParleyEdge>
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={handleNodesChange}
              onEdgesChange={handleEdgesChange}
              onConnect={handleConnect}
              onInit={setFlow}
              className="parley-flow"
              aria-label="Diagram canvas"
              aria-describedby="diagram-canvas-help"
              fitView
              fitViewOptions={{ padding: 0.2, maxZoom: 1.2 }}
              minZoom={0.2}
              maxZoom={2}
              nodesDraggable={!editingLocked}
              nodesConnectable={!editingLocked}
              elementsSelectable={!editingLocked}
              edgesReconnectable={false}
              deleteKeyCode={editingLocked ? null : ["Backspace", "Delete"]}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1}
                color="var(--color-border-subtle)"
              />
              <Controls showInteractive={false} position="bottom-left" />
            </ReactFlow>
            {nodes.length === 0 ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                <p className="max-w-[360px] rounded-panel border border-border-subtle bg-surface-panel px-4 py-3 text-center text-body text-text-secondary">
                  Choose an element from the palette to start this diagram.
                </p>
              </div>
            ) : null}
          </div>

          <p
            id="diagram-canvas-help"
            className="mt-2 text-helper text-text-secondary"
          >
            Drag to move. Drag from a node handle to connect. Select an element
            and press Delete to remove it or F2 to edit its properties.
          </p>
        </div>
        <DiagramProperties
          selection={selection}
          locked={editingLocked}
          headingRef={propertiesHeadingRef}
          labelRef={propertyLabelRef}
          onEdit={handlePropertyEdit}
          onReturn={() => canvasRef.current?.focus()}
        />
      </div>

      <ConfirmDialog
        open={confirmAction !== null}
        title={confirmTitle}
        description={confirmDescription}
        confirmLabel={confirmLabel}
        onConfirm={handleConfirmAction}
        onCancel={() => {
          setConfirmAction(null);
          setPendingExitPath(null);
        }}
      />
    </section>
  );
}
