import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { AlertTriangle, ArrowLeft, PanelRight, Trash2, X } from "lucide-react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  ReactFlow,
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
  type DiagramBendPoint,
  type DiagramDetail,
  type DiagramDocument,
  type DiagramRevisionDetail,
  type Participant,
  type WorkspaceSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { EditorAccount, useLogout } from "../components/AppShell.tsx";
import { EditorDisclosure } from "../components/EditorDisclosure.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { RenameDialog } from "../components/RenameDialog.tsx";
import { EditorWorkspaceNavigation } from "../components/EditorWorkspaceNavigation.tsx";
import { FormAlert } from "../components/FormAlert.tsx";
import {
  ParticipantList,
  PresenceCursors,
  presenceColor,
} from "../diagrams/DiagramPresence.tsx";
import { formatCommentTimestamp } from "../diagrams/comments.ts";
import { DiagramComments } from "../diagrams/DiagramComments.tsx";
import { DiagramDecisions } from "../diagrams/DiagramDecisions.tsx";
import { DiagramHistory } from "../diagrams/DiagramHistory.tsx";
import { DiagramProperties } from "../diagrams/DiagramProperties.tsx";
import { DiagramRevisionPreview } from "../diagrams/DiagramRevisionPreview.tsx";
import { parleyEdgeTypes } from "../diagrams/ParleySameSideEdge.tsx";
import { ParleyCanvasNode } from "../diagrams/ParleyCanvasNode.tsx";
import { StencilPalette } from "../diagrams/StencilPalette.tsx";
import {
  paletteDisabledReason,
  palettePlacementPane,
} from "../diagrams/palette.ts";
import { nodeResizeIntent, type NodeGeometry } from "../diagrams/nodeResize.ts";
import { NodeResizeContext } from "../diagrams/nodeResizeContext.ts";
import { EdgeRouteContext } from "../diagrams/edgeRouteContext.ts";
import {
  bendPointsEqual,
  normalizedBendPoints,
} from "../diagrams/edgeRoute.ts";
import {
  createEdgeId,
  edgeFromConnection,
  createNodeId,
  toFlow,
  type FlowDiagram,
  type ParleyEdge,
  type ParleyNode,
} from "../diagrams/document.ts";
import {
  deletionIntents,
  edgeBendPointsIntent,
  edgeCreateIntent,
  edgePropertyIntent,
  moveIntents,
  nodeCreateIntent,
  nodePropertyIntent,
} from "../diagrams/intents.ts";
import { LiveDiagramEditor } from "../diagrams/liveEditor.ts";
import { describeLiveStatus } from "../diagrams/livePresentation.ts";
import {
  inspectorCanDock,
  inspectorCloseLabel,
  inspectorHideLabel,
  inspectorOpenFocusTarget,
  inspectorPanelFieldLabel,
  inspectorPanelOptions,
  inspectorSurfaceFor,
  inspectorTriggerLabel,
  isInspectorPanel,
  previewCloseFocusTarget,
  readInspectorPreference,
  resolveInspectorDockEscape,
  shouldRestoreInspectorTriggerFocus,
  writeInspectorPreference,
  type InspectorCloseReason,
  type InspectorPanel,
  type InspectorPreference,
  type InspectorSurface,
} from "../diagrams/inspector.ts";
import {
  diagramSelection,
  type PropertyEdit,
  type PropertyTarget,
} from "../diagrams/properties.ts";
import { supportsCornerRounding } from "../diagrams/shapeGeometry.ts";
import {
  createStencilNode,
  stencilLimitReached,
  stencilPlacement,
  type Stencil,
} from "../diagrams/stencils.ts";
import { Link, useRouter, matchRoute, type RoutePath } from "../router.tsx";
import {
  canRenameDiagram,
  diagramErrorMessage,
  isRetryableError,
  workspaceErrorMessage,
} from "../workspaces/presentation.ts";
import { validateDiagramName } from "../workspaces/validation.ts";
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

type InspectorFocusRequest =
  | "selector"
  | "trigger"
  | "properties-label"
  | "properties-heading"
  | "history-heading"
  | "decisions-heading";

function mergeDocumentIntoFlow(
  document: DiagramDocument,
  current: FlowDiagram,
): FlowDiagram {
  const previousNodes = new Map(current.nodes.map((node) => [node.id, node]));
  const previousEdges = new Map(current.edges.map((edge) => [edge.id, edge]));
  const next = toFlow(document);
  return {
    nodes: next.nodes.map((node) => {
      const previous = previousNodes.get(node.id);
      if (!previous) {
        return node;
      }
      if (previous.resizing) {
        // Keep the local resize preview while a remote document update
        // arrives; only the geometry is local, other fields stay current.
        return {
          ...node,
          ...(previous.selected === undefined
            ? {}
            : { selected: previous.selected }),
          position: previous.position,
          ...(previous.width === undefined ? {} : { width: previous.width }),
          ...(previous.height === undefined ? {} : { height: previous.height }),
          ...(previous.measured === undefined
            ? {}
            : { measured: previous.measured }),
          data: {
            ...node.data,
            ...(previous.data.size === undefined
              ? {}
              : { size: previous.data.size }),
          },
          resizing: true,
        };
      }
      return {
        ...node,
        ...(previous.selected === undefined
          ? {}
          : { selected: previous.selected }),
        ...(previous.measured === undefined
          ? {}
          : { measured: previous.measured }),
        ...(previous.dragging
          ? { position: previous.position, dragging: true }
          : {}),
      };
    }),
    edges: next.edges.map((edge) => {
      const previous = previousEdges.get(edge.id);
      return previous
        ? {
            ...edge,
            ...(previous.selected === undefined
              ? {}
              : { selected: previous.selected }),
          }
        : edge;
    }),
  };
}

/**
 * The diagram editor. The realtime socket is the only graph write path: HTTP
 * provides workspace/diagram metadata, while the authoritative graph and
 * version come from the authorized socket snapshot and broadcasts.
 */
export function DiagramEditorPage({
  workspaceId,
  diagramId,
}: {
  workspaceId: string;
  diagramId: string;
}) {
  const auth = useAuth();
  const logout = useLogout(auth.logout);
  const { navigate, route, setNavigationGuard } = useRouter();
  const { getWorkspace, getDiagram, renameDiagram } = useWorkspaces();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const documentDisclosuresRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const navigationOverlayHostRef = useRef<HTMLDivElement>(null);
  const propertiesHeadingRef = useRef<HTMLHeadingElement>(null);
  const historyHeadingRef = useRef<HTMLHeadingElement>(null);
  const decisionsHeadingRef = useRef<HTMLHeadingElement>(null);
  const propertyLabelRef = useRef<HTMLTextAreaElement>(null);
  const suspendBlurCommitRef = useRef(false);
  const blurResetFrameRef = useRef<number | null>(null);
  const inspectorGridRef = useRef<HTMLDivElement>(null);
  const inspectorTriggerRef = useRef<HTMLButtonElement>(null);
  const inspectorSelectorRef = useRef<HTMLSelectElement>(null);
  const inspectorDialogRef = useRef<HTMLDialogElement>(null);
  const previewOpenerRef = useRef<InspectorPanel | null>(null);
  const activeGesturesRef = useRef<Set<string>>(new Set());
  const pendingLayoutRef = useRef(false);
  const canDockRef = useRef(false);
  const sheetOpenRef = useRef(false);
  const appliedLayoutRef = useRef<{ canDock: boolean; dockOpen: boolean }>({
    canDock: false,
    dockOpen: false,
  });
  const pendingFocusRef = useRef<InspectorFocusRequest | null>(null);
  const activeRef = useRef(false);
  const controllerRef = useRef<LiveDiagramEditor | null>(null);
  const activeUserIdRef = useRef<string | null>(auth.user?.id ?? null);

  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [diagramName, setDiagramName] = useState("");
  const [diagramUpdatedAt, setDiagramUpdatedAt] = useState("");
  const [live, setLive] = useState<ReturnType<
    LiveDiagramEditor["getSnapshot"]
  > | null>(null);
  const [presence, setPresence] = useState<{
    scope: string;
    participants: readonly Participant[];
    selfConnectionId: string | null;
  } | null>(null);
  const scope = JSON.stringify([workspaceId, diagramId, auth.user?.id]);
  const participants = useMemo(
    () => (presence?.scope === scope ? presence.participants : []),
    [presence, scope],
  );
  const peers = useMemo(
    () =>
      participants.filter(
        (participant) =>
          participant.connectionId !== presence?.selfConnectionId,
      ),
    [participants, presence?.selfConnectionId],
  );

  const [flowDraft, setFlowDraft] = useState<FlowDiagram>({
    nodes: [],
    edges: [],
  });
  const [flow, setFlow] = useState<ReactFlowInstance<
    ParleyNode,
    ParleyEdge
  > | null>(null);
  const [placementError, setPlacementError] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [propertyDraftDirty, setPropertyDraftDirty] = useState(false);
  const [roundingPreview, setRoundingPreview] = useState<{
    id: string;
    value: number;
  } | null>(null);
  const authUserId = auth.user?.id ?? null;
  const [inspectorPreference, setInspectorPreference] =
    useState<InspectorPreference>(() =>
      readInspectorPreference(auth.user?.id ?? null),
    );
  const preferenceRef = useRef(inspectorPreference);
  preferenceRef.current = inspectorPreference;
  const preferenceVisibleRef = useRef(inspectorPreference.visible);
  const preferenceUserRef = useRef(authUserId);
  const [inspectorLayout, setInspectorLayout] = useState<{
    canDock: boolean;
    dockOpen: boolean;
  }>({ canDock: false, dockOpen: false });
  const [sheetOpen, setSheetOpen] = useState(false);
  const inspectorPanel = inspectorPreference.panel;
  const inspectorPanelRef = useRef<InspectorPanel>(inspectorPanel);
  inspectorPanelRef.current = inspectorPanel;
  const inspectorSurface = inspectorSurfaceFor({
    canDock: inspectorLayout.canDock,
    desktopVisible: inspectorLayout.dockOpen,
    sheetOpen,
  });
  const inspectorSurfaceRef = useRef<InspectorSurface>(inspectorSurface);
  inspectorSurfaceRef.current = inspectorSurface;
  const previousInspectorSurfaceRef = useRef<InspectorSurface>("closed");
  const [previewRevision, setPreviewRevision] =
    useState<DiagramRevisionDetail | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [pendingExitPath, setPendingExitPath] = useState<RoutePath | null>(
    null,
  );
  const { nodes, edges } = flowDraft;
  const pickerBlocked =
    previewRevision !== null || inspectorSurface === "sheet" || confirmExit;

  const handlePickerOpenChange = useCallback((open: boolean) => {
    if (open) {
      for (const container of [
        documentDisclosuresRef.current,
        canvasRef.current,
      ]) {
        container
          ?.querySelectorAll<HTMLDetailsElement>(
            'details[name="editor-disclosure"][open]',
          )
          .forEach((disclosure) => {
            disclosure.open = false;
          });
      }
    }
    setPlacementError(false);
    setPickerOpen(open);
  }, []);

  useEffect(() => {
    if (pickerBlocked) {
      setPickerOpen(false);
    }
  }, [pickerBlocked]);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeUserIdRef.current = auth.user?.id ?? null;
  }, [auth.user?.id]);

  const clearBlurSuppression = useCallback(() => {
    if (blurResetFrameRef.current !== null) {
      window.cancelAnimationFrame(blurResetFrameRef.current);
      blurResetFrameRef.current = null;
    }
    suspendBlurCommitRef.current = false;
  }, []);

  const scheduleBlurSuppressionReset = useCallback(() => {
    if (blurResetFrameRef.current !== null) {
      window.cancelAnimationFrame(blurResetFrameRef.current);
    }
    blurResetFrameRef.current = window.requestAnimationFrame(() => {
      blurResetFrameRef.current = null;
      suspendBlurCommitRef.current = false;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (blurResetFrameRef.current !== null) {
        window.cancelAnimationFrame(blurResetFrameRef.current);
      }
    };
  }, []);

  // Releasing a pointer anywhere ends the brief blur-suppression window even
  // when the press started on Hide/Inspector and was dragged away before click.
  useEffect(() => {
    function releasePointer(): void {
      if (suspendBlurCommitRef.current) {
        scheduleBlurSuppressionReset();
      }
    }
    document.addEventListener("pointerup", releasePointer, true);
    document.addEventListener("pointercancel", releasePointer, true);
    return () => {
      document.removeEventListener("pointerup", releasePointer, true);
      document.removeEventListener("pointercancel", releasePointer, true);
    };
  }, [scheduleBlurSuppressionReset]);

  const persistInspectorPreference = useCallback(
    (next: InspectorPreference) => {
      preferenceRef.current = next;
      preferenceVisibleRef.current = next.visible;
      setInspectorPreference(next);
      writeInspectorPreference(authUserId, next);
    },
    [authUserId],
  );

  // Dock layout changes are applied only when no pan, wheel zoom, node drag,
  // selection drag, connection drag or corner resize is in progress. A
  // pending change waits for every active gesture to settle.
  const applyInspectorLayout = useCallback(() => {
    if (activeGesturesRef.current.size > 0) {
      pendingLayoutRef.current = true;
      return;
    }
    pendingLayoutRef.current = false;
    const nextCanDock = canDockRef.current;
    const nextDockOpen = nextCanDock && preferenceVisibleRef.current;
    const previous = appliedLayoutRef.current;
    if (
      previous.canDock === nextCanDock &&
      previous.dockOpen === nextDockOpen
    ) {
      return;
    }
    const previousOpen = previous.canDock
      ? previous.dockOpen
      : sheetOpenRef.current;
    const nextSheetOpen = nextCanDock
      ? false
      : previous.canDock
        ? preferenceVisibleRef.current
        : sheetOpenRef.current;
    const nextOpen = nextCanDock ? nextDockOpen : nextSheetOpen;
    if (previousOpen && (previous.canDock !== nextCanDock || !nextOpen)) {
      // Hiding or moving between dock and sheet must not let blur commit or
      // discard a local Properties label draft.
      suspendBlurCommitRef.current = true;
    }
    appliedLayoutRef.current = {
      canDock: nextCanDock,
      dockOpen: nextDockOpen,
    };
    setInspectorLayout({ canDock: nextCanDock, dockOpen: nextDockOpen });
    if (sheetOpenRef.current !== nextSheetOpen) {
      sheetOpenRef.current = nextSheetOpen;
      setSheetOpen(nextSheetOpen);
    }
  }, []);

  useLayoutEffect(() => {
    if (loadState.status !== "ready" || workspace === null) {
      return;
    }
    const element = inspectorGridRef.current;
    if (!element) {
      return;
    }
    const measure = () => {
      canDockRef.current = inspectorCanDock(
        element.getBoundingClientRect().width,
      );
      applyInspectorLayout();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [applyInspectorLayout, loadState.status, workspace]);

  const beginGesture = useCallback((key: string) => {
    activeGesturesRef.current.add(key);
  }, []);

  const endGesture = useCallback(
    (key: string) => {
      activeGesturesRef.current.delete(key);
      if (activeGesturesRef.current.size === 0 && pendingLayoutRef.current) {
        applyInspectorLayout();
      }
    },
    [applyInspectorLayout],
  );

  // The same dialog host is a non-modal dock in the grid or a native modal
  // sheet. It stays mounted for the life of the editor, so panels and drafts
  // survive hide, panel changes and dock-sheet transitions.
  useLayoutEffect(() => {
    const dialog = inspectorDialogRef.current;
    if (!dialog) {
      return;
    }
    const previous = previousInspectorSurfaceRef.current;
    previousInspectorSurfaceRef.current = inspectorSurface;
    const activeElement = document.activeElement;
    if (
      suspendBlurCommitRef.current &&
      activeElement instanceof HTMLElement &&
      dialog.contains(activeElement)
    ) {
      // Dispatch the blur while suppression is guaranteed active, instead of
      // leaving it to a later style recalc after the suppression frame clears.
      activeElement.blur();
    }
    if (inspectorSurface === "closed") {
      if (dialog.open) {
        dialog.close();
      }
      return;
    }
    const preserveFocus =
      previous !== "closed" &&
      previous !== inspectorSurface &&
      activeElement instanceof HTMLElement &&
      dialog.contains(activeElement)
        ? activeElement
        : null;
    if (inspectorSurface === "dock") {
      if (dialog.open && dialog.matches(":modal")) {
        dialog.close();
      }
      if (!dialog.open) {
        dialog.show();
      }
    } else {
      if (dialog.open) {
        dialog.close();
      }
      if (!dialog.open) {
        dialog.showModal();
      }
    }
    if (
      preserveFocus &&
      dialog.open &&
      dialog.contains(preserveFocus) &&
      !preserveFocus.matches(":disabled")
    ) {
      preserveFocus.focus();
    }
    // The host unmounts while loading or recovering and remounts in the same
    // surface, so the ready/workspace/diagram transition must re-show it.
  }, [diagramId, inspectorSurface, loadState.status, workspace]);

  useEffect(() => {
    if (!suspendBlurCommitRef.current) {
      return;
    }
    scheduleBlurSuppressionReset();
  }, [inspectorSurface, scheduleBlurSuppressionReset]);

  useEffect(() => {
    if (preferenceUserRef.current === authUserId) {
      return;
    }
    preferenceUserRef.current = authUserId;
    const previousOpen =
      appliedLayoutRef.current.dockOpen || sheetOpenRef.current;
    if (previousOpen) {
      suspendBlurCommitRef.current = true;
      scheduleBlurSuppressionReset();
    }
    const next = readInspectorPreference(authUserId);
    preferenceRef.current = next;
    preferenceVisibleRef.current = next.visible;
    setInspectorPreference(next);
    sheetOpenRef.current = false;
    setSheetOpen(false);
    applyInspectorLayout();
  }, [applyInspectorLayout, authUserId, scheduleBlurSuppressionReset]);

  // A saved-revision preview belongs to one diagram/account scope. Opening or
  // closing it never replaces the live graph or disturbs the live connection.
  useEffect(() => {
    previewOpenerRef.current = null;
    setPreviewRevision(null);
    if (sheetOpenRef.current) {
      suspendBlurCommitRef.current = true;
      sheetOpenRef.current = false;
      setSheetOpen(false);
    }
  }, [scope]);

  // The preview is not a live presence surface: hide the live cursor while it
  // covers the canvas and restore presence updates once it closes.
  useEffect(() => {
    if (previewRevision !== null) {
      controllerRef.current?.updatePresence({ cursor: null });
    }
  }, [previewRevision]);

  useEffect(() => {
    const userId = auth.user?.id;
    if (!userId) {
      return;
    }
    const controller = new LiveDiagramEditor({
      workspaceId,
      diagramId,
      userId,
      getActiveUserId: () => activeUserIdRef.current,
      onSessionExpired: auth.expireSession,
    });
    controllerRef.current = controller;
    const unsubscribe = controller.subscribe((snapshot) => {
      if (activeRef.current) {
        setLive(snapshot);
      }
    });
    const unsubscribePresence = controller.subscribePresence(
      (participants, selfConnectionId) => {
        setPresence({ scope, participants, selfConnectionId });
      },
    );
    setPresence(null);
    setLive(controller.getSnapshot());
    controller.start();
    return () => {
      unsubscribe();
      unsubscribePresence();
      controller.stop();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [workspaceId, diagramId, auth.user?.id, auth.expireSession, scope]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoadState({ status: "loading" });
    setWorkspace(null);
    setDiagramName("");
    setDiagramUpdatedAt("");
    setPlacementError(false);
    setPickerOpen(false);
    setPropertyDraftDirty(false);
    setRoundingPreview(null);
    setPreviewRevision(null);
    setConfirmExit(false);
    setPendingExitPath(null);
    // A data reload behaves like a fresh entry for the transient narrow sheet.
    // Desktop visibility/panel preference stays remembered separately.
    if (sheetOpenRef.current) {
      sheetOpenRef.current = false;
      setSheetOpen(false);
    }
    clearBlurSuppression();
    pendingFocusRef.current = null;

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

      // HTTP supplies metadata only. The authoritative graph and version come
      // from the socket snapshot and are never seeded from this response.
      const diagram = diagramResult.data;
      setWorkspace(workspaceResult.data);
      setDiagramName(diagram.name);
      setDiagramUpdatedAt(diagram.updatedAt);
      setLoadState({ status: "ready" });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    clearBlurSuppression,
    getDiagram,
    getWorkspace,
    reloadGeneration,
    workspaceId,
    diagramId,
  ]);

  useEffect(() => {
    if (loadState.status === "ready") {
      headingRef.current?.focus();
    }
  }, [loadState.status]);

  const liveDocument = live?.document ?? null;
  const documentKey = useMemo(
    () => (liveDocument ? JSON.stringify(liveDocument) : ""),
    [liveDocument],
  );

  useEffect(() => {
    if (!liveDocument) {
      setFlowDraft((current) =>
        current.nodes.length === 0 && current.edges.length === 0
          ? current
          : { nodes: [], edges: [] },
      );
      return;
    }
    setFlowDraft((current) => mergeDocumentIntoFlow(liveDocument, current));
    // documentKey tracks the serialized draft; liveDocument is the matching
    // value for this key.
  }, [documentKey]);

  useEffect(() => {
    if (!liveDocument) {
      setFlow(null);
    }
  }, [liveDocument]);

  // Once workspace access is removed, discard inaccessible review previews,
  // unsaved Property text and exit drafts in addition to the live editor's own
  // graph/pending-edit cleanup. The affected editor cannot recover by retrying.
  useEffect(() => {
    if (live?.unavailableReason !== "access-revoked") {
      return;
    }
    setPreviewRevision(null);
    setConfirmExit(false);
    setPendingExitPath(null);
    setPropertyDraftDirty(false);
    controllerRef.current?.setPropertyTextDirty(false);
  }, [live?.unavailableReason]);

  const canEdit = live?.canEdit ?? false;
  const confirmedDocument = live?.confirmed?.document ?? null;
  const editingLocked = !canEdit;
  const status = describeLiveStatus(live);
  const selection = useMemo(() => diagramSelection(flowDraft), [flowDraft]);
  const handleRoundingPreview = useCallback(
    (target: PropertyTarget, value: number | null) => {
      if (target.kind !== "node") {
        return;
      }
      setRoundingPreview((current) => {
        if (value === null) {
          return current?.id === target.id ? null : current;
        }
        return { id: target.id, value };
      });
    },
    [],
  );

  // A pending rounding preview belongs to one selected shape node only. It is
  // discarded when the target changes, disappears, locks or a preview opens.
  useEffect(() => {
    setRoundingPreview((current) => {
      if (current === null) {
        return current;
      }
      if (
        selection.kind !== "node" ||
        selection.element.id !== current.id ||
        !canEdit ||
        previewRevision !== null
      ) {
        return null;
      }
      const node = liveDocument?.nodes.find((item) => item.id === current.id);
      if (
        !node ||
        node.type !== "shape" ||
        !supportsCornerRounding(node.shape ?? "rectangle")
      ) {
        return null;
      }
      const stored = node.cornerRounding ?? 0;
      return stored === current.value ? null : current;
    });
  }, [selection, canEdit, previewRevision, liveDocument]);
  const hasPendingWork =
    (live?.pendingCount ?? 0) > 0 ||
    (live?.recoveryUnconfirmedCount ?? 0) > 0 ||
    propertyDraftDirty;

  const handleNodeResizeStart = useCallback(() => {
    beginGesture("resize");
  }, [beginGesture]);
  const handleNodeResizeEnd = useCallback(
    (nodeId: string, geometry: NodeGeometry) => {
      try {
        const controller = controllerRef.current;
        if (
          !canEdit ||
          previewRevision !== null ||
          !liveDocument ||
          !controller
        ) {
          return;
        }
        const node = liveDocument.nodes.find((item) => item.id === nodeId);
        if (!node) {
          return;
        }
        const intent = nodeResizeIntent(node, geometry);
        if (intent) {
          controller.enqueue(intent);
        }
      } finally {
        endGesture("resize");
      }
    },
    [canEdit, endGesture, liveDocument, previewRevision],
  );
  const resizeContext = useMemo(
    () => ({
      canResize: canEdit && previewRevision === null,
      onResizeStart: handleNodeResizeStart,
      onResizeEnd: handleNodeResizeEnd,
    }),
    [canEdit, handleNodeResizeEnd, handleNodeResizeStart, previewRevision],
  );

  const handleRouteEditStart = useCallback(() => {
    beginGesture("bend-drag");
  }, [beginGesture]);
  const handleRouteEditEnd = useCallback(() => {
    endGesture("bend-drag");
  }, [endGesture]);
  const handleCommitBendPoints = useCallback(
    (
      edgeId: string,
      expected: readonly DiagramBendPoint[],
      next: readonly DiagramBendPoint[] | null,
    ): boolean => {
      const controller = controllerRef.current;
      if (!canEdit || previewRevision !== null || !controller) {
        return false;
      }
      // Read the controller's current draft instead of React state so a
      // remote update that arrived since the last render is already visible.
      const snapshot = controller.getSnapshot();
      const latestDocument = snapshot.document ?? liveDocument;
      if (!snapshot.canEdit || !latestDocument) {
        return false;
      }
      const edge = latestDocument.edges.find((item) => item.id === edgeId);
      if (!edge) {
        return false;
      }
      // A conflicting remote route change must win; never overwrite it with
      // a stale local drag or edit.
      if (!bendPointsEqual(normalizedBendPoints(edge.bendPoints), expected)) {
        return false;
      }
      const intent = edgeBendPointsIntent(edge, next);
      return intent ? controller.enqueue(intent) : false;
    },
    [canEdit, liveDocument, previewRevision],
  );
  const routeContext = useMemo(
    () => ({
      editable: canEdit && previewRevision === null,
      commitBendPoints: handleCommitBendPoints,
      beginRouteEdit: handleRouteEditStart,
      endRouteEdit: handleRouteEditEnd,
    }),
    [
      canEdit,
      handleCommitBendPoints,
      handleRouteEditEnd,
      handleRouteEditStart,
      previewRevision,
    ],
  );

  const dismissInspector = useCallback(
    (reason: InspectorCloseReason) => {
      suspendBlurCommitRef.current = true;
      const next = { ...preferenceRef.current, visible: false };
      persistInspectorPreference(next);
      pendingFocusRef.current = shouldRestoreInspectorTriggerFocus(reason)
        ? "trigger"
        : null;
      if (appliedLayoutRef.current.canDock) {
        applyInspectorLayout();
      } else if (sheetOpenRef.current) {
        sheetOpenRef.current = false;
        setSheetOpen(false);
      }
    },
    [applyInspectorLayout, persistInspectorPreference],
  );

  const openInspector = useCallback(
    (withPropertiesShortcut: boolean) => {
      clearBlurSuppression();
      const nextPanel = withPropertiesShortcut
        ? "properties"
        : preferenceRef.current.panel;
      persistInspectorPreference({ visible: true, panel: nextPanel });
      if (withPropertiesShortcut) {
        const editingAvailable =
          !editingLocked &&
          (selection.kind === "node" || selection.kind === "edge");
        pendingFocusRef.current =
          inspectorOpenFocusTarget({
            viaPropertiesShortcut: true,
            editingAvailable,
          }) === "label"
            ? "properties-label"
            : "properties-heading";
      } else {
        pendingFocusRef.current = "selector";
      }
      if (appliedLayoutRef.current.canDock) {
        applyInspectorLayout();
      } else if (!canDockRef.current) {
        sheetOpenRef.current = true;
        setSheetOpen(true);
      } else {
        sheetOpenRef.current = false;
        setSheetOpen(false);
        applyInspectorLayout();
      }
    },
    [
      applyInspectorLayout,
      clearBlurSuppression,
      editingLocked,
      persistInspectorPreference,
      selection.kind,
    ],
  );

  useEffect(() => {
    const request = pendingFocusRef.current;
    if (request === null) {
      return;
    }
    if (request === "trigger") {
      if (inspectorSurface !== "closed") {
        return;
      }
    } else if (inspectorSurface === "closed") {
      return;
    }
    pendingFocusRef.current = null;
    switch (request) {
      case "trigger":
        inspectorTriggerRef.current?.focus();
        break;
      case "selector":
        inspectorSelectorRef.current?.focus();
        break;
      case "properties-label": {
        const label = propertyLabelRef.current;
        if (!editingLocked && label) {
          label.focus();
          const end = label.value.length;
          label.setSelectionRange(end, end);
        } else {
          propertiesHeadingRef.current?.focus();
        }
        break;
      }
      case "properties-heading":
        propertiesHeadingRef.current?.focus();
        break;
      case "history-heading":
        (historyHeadingRef.current ?? inspectorSelectorRef.current)?.focus();
        break;
      case "decisions-heading":
        (decisionsHeadingRef.current ?? inspectorSelectorRef.current)?.focus();
        break;
    }
  }, [editingLocked, inspectorPanel, inspectorSurface, previewRevision]);

  useEffect(() => {
    if (inspectorSurface !== "dock") {
      return;
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.isComposing) {
        return;
      }
      const dialog = inspectorDialogRef.current;
      const active = document.activeElement;
      const focusWithinInspector =
        (dialog?.contains(active) ?? false) ||
        inspectorTriggerRef.current === active;
      const anotherModalDialog = Array.from(
        document.querySelectorAll("dialog[open]"),
      ).some((item) => item !== dialog && item.matches(":modal"));
      const higherPriorityOverlayOpen =
        anotherModalDialog ||
        document.getElementById("revision-preview-heading") !== null;
      if (
        !resolveInspectorDockEscape({
          focusWithinInspector,
          higherPriorityOverlayOpen,
          defaultPrevented: event.defaultPrevented,
        })
      ) {
        return;
      }
      event.preventDefault();
      dismissInspector("escape");
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [dismissInspector, inspectorSurface]);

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
        setPendingExitPath(null);
      } else {
        setPendingExitPath(nextRoute.path);
      }
      setConfirmExit(true);
      return false;
    };
    setNavigationGuard(guard);
    return () => setNavigationGuard(null);
  }, [hasPendingWork, route.path, setNavigationGuard]);

  function requestExit(pathname: string): void {
    const matched = matchRoute(pathname);
    if (matched.kind === "not-found") {
      return;
    }
    const target = matched.path;
    if (hasPendingWork) {
      setPendingExitPath(target);
      setConfirmExit(true);
      return;
    }
    navigate(target);
  }

  useEffect(() => {
    if (!hasPendingWork) {
      return;
    }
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

  const handlePresenceSelection = useCallback(
    ({ nodes, edges }: { nodes: ParleyNode[]; edges: ParleyEdge[] }) => {
      controllerRef.current?.updatePresence({
        nodeIds: nodes.map((node) => node.id),
        edgeIds: edges.map((edge) => edge.id),
      });
    },
    [],
  );

  useEffect(() => {
    const clearCursor = () =>
      controllerRef.current?.updatePresence({ cursor: null });
    window.addEventListener("blur", clearCursor);
    return () => window.removeEventListener("blur", clearCursor);
  }, []);

  const remoteSelection = useMemo(() => {
    const nodeColors = new Map<string, string>();
    const edgeColors = new Map<string, string>();
    for (const peer of peers) {
      const color = presenceColor(peer.userId);
      for (const id of peer.nodeIds) {
        nodeColors.set(id, color);
      }
      for (const id of peer.edgeIds) {
        edgeColors.set(id, color);
      }
    }
    return { nodeColors, edgeColors };
  }, [peers]);
  const presentedNodes = useMemo(
    () =>
      nodes.map((node) => {
        const previewValue =
          roundingPreview !== null &&
          roundingPreview.id === node.id &&
          node.data.nodeType === "shape" &&
          supportsCornerRounding(node.data.shape ?? "rectangle")
            ? roundingPreview.value
            : null;
        const withPreview =
          previewValue !== null
            ? { ...node, data: { ...node.data, cornerRounding: previewValue } }
            : node;
        const color = remoteSelection.nodeColors.get(node.id);
        return color
          ? {
              ...withPreview,
              style: { ...withPreview.style, boxShadow: `0 0 0 3px ${color}` },
            }
          : withPreview;
      }),
    [nodes, remoteSelection, roundingPreview],
  );
  const presentedEdges = useMemo(
    () =>
      edges.map((edge) => {
        const color = remoteSelection.edgeColors.get(edge.id);
        return color
          ? {
              ...edge,
              style: {
                ...edge.style,
                filter: `drop-shadow(0 0 2px ${color}) drop-shadow(0 0 2px ${color})`,
              },
            }
          : edge;
      }),
    [edges, remoteSelection],
  );

  function handleNodesChange(changes: NodeChange<ParleyNode>[]): void {
    const allowed = changes.filter((change) => {
      if (change.type === "remove") {
        return false;
      }
      if (change.type === "position" && !canEdit) {
        return false;
      }
      if (change.type === "dimensions" && change.setAttributes && !canEdit) {
        return false;
      }
      return true;
    });
    if (allowed.length === 0) {
      return;
    }
    // Resize drags stay local: React Flow updates dimensions and position as
    // preview changes here. The operation is committed once by onResizeEnd.
    const resizedSizes = new Map<string, { width: number; height: number }>();
    if (canEdit) {
      for (const change of allowed) {
        if (
          change.type === "dimensions" &&
          change.setAttributes &&
          change.dimensions
        ) {
          resizedSizes.set(change.id, {
            width: change.dimensions.width,
            height: change.dimensions.height,
          });
        }
      }
    }
    setFlowDraft((current) => {
      const nextNodes = applyNodeChanges(allowed, current.nodes);
      if (resizedSizes.size === 0) {
        return { ...current, nodes: nextNodes };
      }
      return {
        ...current,
        nodes: nextNodes.map((node) => {
          const size = resizedSizes.get(node.id);
          return size ? { ...node, data: { ...node.data, size } } : node;
        }),
      };
    });
  }

  function handleEdgesChange(changes: EdgeChange<ParleyEdge>[]): void {
    const allowed = changes.filter((change) => change.type !== "remove");
    if (allowed.length === 0) {
      return;
    }
    setFlowDraft((current) => ({
      ...current,
      edges: applyEdgeChanges(allowed, current.edges),
    }));
  }

  function handleConnect(connection: Connection): void {
    if (!canEdit || !controllerRef.current) {
      return;
    }
    const edge = edgeFromConnection(connection, createEdgeId());
    if (edge) controllerRef.current.enqueue(edgeCreateIntent(edge));
  }

  function handleNodeDragStop(
    _event: unknown,
    node: ParleyNode,
    draggedNodes: ParleyNode[],
  ): void {
    try {
      setFlowDraft((current) => ({
        ...current,
        nodes: current.nodes.map((item) =>
          item.dragging ? { ...item, dragging: false } : item,
        ),
      }));
      if (!canEdit || !liveDocument || !controllerRef.current) {
        return;
      }
      const moved = draggedNodes.length > 0 ? draggedNodes : [node];
      const positions = new Map<string, { x: number; y: number }>();
      for (const item of moved) {
        positions.set(item.id, {
          x: item.position.x,
          y: item.position.y,
        });
      }
      const intents = moveIntents(liveDocument.nodes, positions);
      if (intents.length > 0) {
        controllerRef.current.enqueueAll(intents);
      }
    } finally {
      endGesture("node-drag");
    }
  }

  function requestDeletion(
    nodeIds: Iterable<string>,
    edgeIds: Iterable<string>,
  ): number {
    if (!canEdit || !controllerRef.current) {
      return 0;
    }
    const intents = deletionIntents(
      flowDraft.nodes,
      flowDraft.edges,
      new Set(nodeIds),
      new Set(edgeIds),
    );
    return controllerRef.current.enqueueAll(intents);
  }

  function handleDeleteSelected(event: MouseEvent<HTMLButtonElement>): void {
    const nodeIds = new Set(
      nodes.filter((node) => node.selected).map((node) => node.id),
    );
    const edgeIds = new Set(
      edges.filter((edge) => edge.selected).map((edge) => edge.id),
    );
    if (nodeIds.size === 0 && edgeIds.size === 0) {
      return;
    }
    const enqueued = requestDeletion(nodeIds, edgeIds);
    if (enqueued > 0 && event.detail === 0) {
      canvasRef.current?.focus({ preventScroll: true });
    }
  }

  async function handleBeforeDelete({
    nodes: deletedNodes,
    edges: deletedEdges,
  }: {
    nodes: ParleyNode[];
    edges: ParleyEdge[];
  }): Promise<boolean> {
    if (!canEdit) {
      return false;
    }
    const nodeIds = new Set(deletedNodes.map((node) => node.id));
    const edgeIds = new Set(deletedEdges.map((edge) => edge.id));
    for (const item of flowDraft.nodes) {
      if (item.selected) {
        nodeIds.add(item.id);
      }
    }
    for (const item of flowDraft.edges) {
      if (item.selected) {
        edgeIds.add(item.id);
      }
    }
    requestDeletion(nodeIds, edgeIds);
    return false;
  }

  function handleAddStencil(
    stencil: Stencil,
    picker: DOMRectReadOnly,
  ): boolean {
    const canvas = canvasRef.current;
    const controller = controllerRef.current;
    const snapshot = controller?.getSnapshot();
    if (
      !snapshot?.canEdit ||
      !controller ||
      !flow?.viewportInitialized ||
      !canvas ||
      pickerBlocked ||
      stencilLimitReached(snapshot.document?.nodes.length ?? 0)
    ) {
      return false;
    }
    const rect = canvas.getBoundingClientRect();
    const left = rect.left + canvas.clientLeft;
    const top = rect.top + canvas.clientTop;
    const tools = canvas.querySelector("[data-canvas-tools]");
    const zoom = flow.getZoom();
    const pane = palettePlacementPane(
      {
        left: Math.max(0, left),
        top: Math.max(0, top),
        right: Math.min(
          left + canvas.clientWidth,
          document.documentElement.clientWidth,
        ),
        bottom: Math.min(
          top + canvas.clientHeight,
          document.documentElement.clientHeight,
          (tools?.getBoundingClientRect().top ?? rect.bottom) - 8,
        ),
      },
      picker,
      zoom,
    );
    const position = pane
      ? stencilPlacement(
          pane,
          zoom,
          snapshot.document?.nodes.length ?? 0,
          flow.screenToFlowPosition,
        )
      : null;
    setPlacementError(position === null);
    if (position === null) {
      return false;
    }
    const id = createNodeId();
    const node = createStencilNode(stencil, position, id);
    return controller.enqueue(nodeCreateIntent(node));
  }

  function handlePropertyEdit(
    target: PropertyTarget,
    edit: PropertyEdit,
  ): boolean {
    const controller = controllerRef.current;
    if (!canEdit || !liveDocument || !controller) {
      return false;
    }
    if (target.kind === "node") {
      const node = liveDocument.nodes.find((item) => item.id === target.id);
      const intent = node && nodePropertyIntent(node, edit);
      return intent ? controller.enqueue(intent) : false;
    }
    const edge = liveDocument.edges.find((item) => item.id === target.id);
    const intent = edge && edgePropertyIntent(edge, edit);
    return intent ? controller.enqueue(intent) : false;
  }

  function focusPropertyField(): void {
    const label = propertyLabelRef.current;
    if (!editingLocked && label) {
      label.focus();
      const end = label.value.length;
      label.setSelectionRange(end, end);
    } else {
      propertiesHeadingRef.current?.focus();
    }
  }

  /**
   * F2 explicitly opens Properties even when the inspector is closed or
   * another panel is selected. The pending focus lands on the label end (or
   * the Properties heading when editing is unavailable) once it is visible.
   */
  function focusProperties(): void {
    if (inspectorSurface === "closed") {
      openInspector(true);
      return;
    }
    if (inspectorPanel !== "properties") {
      persistInspectorPreference({
        ...preferenceRef.current,
        panel: "properties",
      });
      const editingAvailable =
        !editingLocked &&
        (selection.kind === "node" || selection.kind === "edge");
      pendingFocusRef.current =
        inspectorOpenFocusTarget({
          viaPropertiesShortcut: true,
          editingAvailable,
        }) === "label"
          ? "properties-label"
          : "properties-heading";
      return;
    }
    pendingFocusRef.current = null;
    focusPropertyField();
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

  function handleConfirmExit(): void {
    const target: RoutePath = pendingExitPath ?? `/workspaces/${workspaceId}`;
    setPendingExitPath(null);
    setConfirmExit(false);
    navigate(target);
  }

  function handleStatusAction(): void {
    const controller = controllerRef.current;
    if (!controller) {
      return;
    }
    if (status.action === "resync") {
      controller.resync();
    } else if (status.action === "retry") {
      controller.reconnect();
    }
  }

  function handleDismissRecovery(): void {
    controllerRef.current?.dismissRecovery();
  }

  const handlePropertyDraftChange = useCallback((dirty: boolean) => {
    setPropertyDraftDirty(dirty);
    controllerRef.current?.setPropertyTextDirty(dirty);
  }, []);

  function handleInspectorPanelChange(panel: InspectorPanel): void {
    if (panel === inspectorPanel) {
      return;
    }
    persistInspectorPreference({ ...preferenceRef.current, panel });
  }

  const handlePreviewChange = useCallback(
    (opener: InspectorPanel, revision: DiagramRevisionDetail | null) => {
      if (revision !== null) {
        documentDisclosuresRef.current
          ?.querySelectorAll<HTMLDetailsElement>("details[open]")
          .forEach((disclosure) => {
            disclosure.open = false;
          });
        previewOpenerRef.current = opener;
        if (inspectorSurfaceRef.current === "sheet") {
          suspendBlurCommitRef.current = true;
          sheetOpenRef.current = false;
          setSheetOpen(false);
          pendingFocusRef.current = null;
        }
        setPreviewRevision(revision);
        return;
      }
      const openerPanel = previewOpenerRef.current;
      previewOpenerRef.current = null;
      const target = previewCloseFocusTarget({
        openerPanel,
        activePanel: inspectorPanelRef.current,
        surfaceOpen: inspectorSurfaceRef.current !== "closed",
      });
      if (target === "trigger") {
        pendingFocusRef.current = "trigger";
      } else if (target === "opener" && openerPanel === "history") {
        pendingFocusRef.current = "history-heading";
      } else if (target === "opener" && openerPanel === "decisions") {
        pendingFocusRef.current = "decisions-heading";
      } else {
        pendingFocusRef.current = "selector";
      }
      setPreviewRevision(null);
    },
    [],
  );
  const handleHistoryPreviewChange = useCallback(
    (revision: DiagramRevisionDetail | null) => {
      handlePreviewChange("history", revision);
    },
    [handlePreviewChange],
  );
  const handleDecisionsPreviewChange = useCallback(
    (revision: DiagramRevisionDetail | null) => {
      handlePreviewChange("decisions", revision);
    },
    [handlePreviewChange],
  );
  const handlePreviewClose = useCallback(() => {
    handlePreviewChange("history", null);
  }, [handlePreviewChange]);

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

  const protectPropertyDraft = () => {
    suspendBlurCommitRef.current = true;
  };
  const account = auth.user ? (
    <EditorAccount
      user={auth.user}
      logout={logout}
      onPointerDown={protectPropertyDraft}
    />
  ) : null;
  const fallbackBar = (
    <header className="relative z-30 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
      {backToWorkspaces}
      {account}
    </header>
  );

  if (live?.sessionExpired) {
    return null;
  }

  if (live?.unavailableReason === "access-revoked") {
    return (
      <section aria-labelledby="diagram-heading">
        {fallbackBar}
        <div className="mt-8">
          <h1
            id="diagram-heading"
            tabIndex={-1}
            className="text-page text-text-primary"
          >
            Access removed
          </h1>
          <p className="mt-2 max-w-[560px] text-body text-text-secondary">
            You no longer have access to this workspace. Its diagrams and review
            records are no longer available here.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Link
              to="/workspaces"
              className="parley-button parley-button--primary parley-button--auto inline-flex"
            >
              Back to all workspaces
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const diagramNoLongerAvailable =
    (loadState.status === "error" &&
      loadState.source === "diagram" &&
      loadState.error.status === 404) ||
    live?.unavailableReason === "diagram-deleted";

  if (diagramNoLongerAvailable) {
    return (
      <section aria-labelledby="diagram-heading">
        {fallbackBar}
        <div className="mt-8">
          <h1
            id="diagram-heading"
            tabIndex={-1}
            className="text-page text-text-primary"
          >
            Diagram no longer available
          </h1>
          <p className="mt-2 max-w-[560px] text-body text-text-secondary">
            This diagram is no longer available. It may have been deleted, its
            workspace may have been deleted, or you may no longer have access.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Link
              to={`/workspaces/${workspaceId}`}
              className="parley-button parley-button--secondary parley-button--auto inline-flex"
            >
              Back to workspace
            </Link>
            <Link
              to="/workspaces"
              className="parley-button parley-button--primary parley-button--auto inline-flex"
            >
              Back to all workspaces
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (loadState.status === "loading") {
    return (
      <section>
        {fallbackBar}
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
        {fallbackBar}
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

  if (workspace === null) {
    return null;
  }

  const statusClass =
    status.tone === "success"
      ? "text-success"
      : status.tone === "warning"
        ? "text-warning"
        : status.tone === "danger"
          ? "text-danger"
          : "text-text-secondary";
  const atNodeLimit = stencilLimitReached(liveDocument?.nodes.length ?? 0);
  const showRecovery =
    Boolean(live?.recovery) && (live?.recoveryUnconfirmedCount ?? 0) > 0;
  const showBanner =
    status.detail !== null ||
    Boolean(live?.notice) ||
    showRecovery ||
    ((live?.pendingCount ?? 0) > 0 && status.kind !== "saving");
  const unconfirmedPending =
    live && live.pendingCount > 0 && status.kind !== "saving"
      ? live.pendingCount
      : 0;

  return (
    <section
      aria-labelledby="diagram-editor-heading"
      className="flex min-h-[70vh] flex-col lg:h-full lg:min-h-0"
    >
      <header className="relative z-30 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border-subtle pb-2">
        <EditorWorkspaceNavigation
          currentWorkspaceId={workspaceId}
          overlayHostRef={navigationOverlayHostRef}
          previewOpen={previewRevision !== null}
          sheetBlocked={inspectorSurface === "sheet"}
          pickerOpen={pickerOpen && !pickerBlocked}
          onNavigate={requestExit}
        />
        <a
          href={`/workspaces/${workspaceId}`}
          onClick={handleBackClick}
          className="inline-flex min-w-0 max-w-full items-center gap-2 text-body text-text-secondary hover:text-text-primary xl:max-w-56"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="break-all">Back to {workspace.name}</span>
        </a>
        <h1
          id="diagram-editor-heading"
          ref={headingRef}
          tabIndex={-1}
          className="min-w-0 basis-full break-words text-section text-text-primary xl:min-w-32 xl:flex-1 xl:truncate"
        >
          {diagramName}
        </h1>
        <div
          data-editor-live-status
          className="flex basis-full flex-wrap items-center gap-2 border-t border-border-subtle pt-1.5 xl:basis-auto xl:border-0 xl:pt-0"
        >
          <p
            id="diagram-live-status"
            role="status"
            aria-live="polite"
            aria-busy={status.kind === "connecting" || status.kind === "saving"}
            className={`text-helper font-medium ${statusClass}`}
          >
            {status.text}
          </p>
          {status.action !== null ? (
            <button
              type="button"
              onClick={handleStatusAction}
              className="parley-button parley-button--secondary parley-button--auto"
            >
              {status.action === "resync" ? "Resync" : "Retry"}
            </button>
          ) : null}
        </div>
        <div
          ref={documentDisclosuresRef}
          inert={previewRevision !== null}
          className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-1"
        >
          <EditorDisclosure
            label="Document details"
            onPointerDown={protectPropertyDraft}
          >
            <p className="break-words font-semibold">{diagramName}</p>
            <p className="mt-1 text-helper text-text-secondary">
              Confirmed version {live?.confirmedVersion ?? "…"}
            </p>
            {diagramUpdatedAt ? (
              <p className="text-helper text-text-secondary">
                Updated{" "}
                <time dateTime={diagramUpdatedAt}>
                  {formatCommentTimestamp(diagramUpdatedAt) ||
                    "Date unavailable"}
                </time>
              </p>
            ) : null}
            {canRenameDiagram(workspace.role) ? (
              <div className="mt-2">
                <RenameDialog<DiagramDetail>
                  triggerLabel="Rename diagram"
                  triggerClassName="parley-button parley-button--secondary parley-button--auto"
                  title="Rename diagram"
                  description="Update the diagram name shown in its list and editor header."
                  fieldLabel="Diagram name"
                  inputName="name"
                  maxLength={diagramLimits.nameMaxLength}
                  placeholder="Checkout topology"
                  submitLabel="Save name"
                  currentName={diagramName}
                  validate={validateDiagramName}
                  onSubmit={(name) =>
                    renameDiagram(workspaceId, diagramId, name)
                  }
                  onRenamed={(diagram) => {
                    setDiagramName(diagram.name);
                    setDiagramUpdatedAt(diagram.updatedAt);
                  }}
                  fallbackFocusRef={headingRef}
                />
              </div>
            ) : null}
          </EditorDisclosure>
          {auth.user ? (
            <ParticipantList
              participants={participants}
              userId={auth.user.id}
              onPointerDown={protectPropertyDraft}
            />
          ) : null}
          {account}
        </div>
      </header>

      {showBanner ? (
        <div
          role={status.tone === "danger" ? "alert" : "status"}
          className="mt-3 flex items-start gap-2 rounded-control border border-warning/30 bg-warning-soft px-3 py-2 text-body text-warning"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 space-y-1">
            {status.detail !== null ? (
              <p className="font-medium">{status.detail}</p>
            ) : null}
            {unconfirmedPending > 0 ? (
              <p>
                {unconfirmedPending === 1
                  ? "1 local change is not confirmed."
                  : `${unconfirmedPending} local changes are not confirmed.`}
              </p>
            ) : null}
            {live?.notice ? <p>{live.notice}</p> : null}
          </div>
          {live?.recovery && showRecovery ? (
            <button
              type="button"
              onClick={handleDismissRecovery}
              className="parley-button parley-button--secondary parley-button--auto"
            >
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="relative z-[21] mt-3 flex flex-wrap items-start justify-between gap-3">
        <StencilPalette
          key={scope}
          open={pickerOpen && !pickerBlocked}
          blocked={pickerBlocked}
          onOpenChange={handlePickerOpenChange}
          disabledReason={paletteDisabledReason({
            canvasReady:
              liveDocument !== null && Boolean(flow?.viewportInitialized),
            editingLocked,
            atNodeLimit,
          })}
          placementError={placementError}
          onPointerDown={protectPropertyDraft}
          onReturn={() => canvasRef.current?.focus({ preventScroll: true })}
          onAdd={handleAddStencil}
        />
        <button
          ref={inspectorTriggerRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={inspectorSurface !== "closed"}
          aria-controls="diagram-inspector"
          onPointerDown={() => {
            suspendBlurCommitRef.current = true;
          }}
          onPointerUp={scheduleBlurSuppressionReset}
          onPointerCancel={scheduleBlurSuppressionReset}
          onClick={() => {
            if (inspectorSurface === "closed") {
              openInspector(false);
            } else {
              dismissInspector("toggle");
            }
          }}
          className="parley-button parley-button--secondary parley-button--auto h-9 shrink-0"
        >
          <PanelRight className="h-4 w-4" aria-hidden="true" />
          <span>{inspectorTriggerLabel}</span>
        </button>
      </div>

      <div
        ref={inspectorGridRef}
        className={`relative mt-3 grid min-w-0 flex-1 gap-[12px] lg:min-h-0 lg:grid-rows-[minmax(0,1fr)] ${
          inspectorLayout.dockOpen
            ? "grid-cols-[minmax(0,1fr)_320px]"
            : "grid-cols-[minmax(0,1fr)]"
        }`}
      >
        <div
          ref={navigationOverlayHostRef}
          className="pointer-events-none absolute inset-y-0 left-0 z-20 w-56"
        />
        <div className="flex min-w-0 flex-col lg:min-h-0">
          <div
            ref={canvasRef}
            data-parley-canvas
            role="group"
            aria-label="Canvas editing area"
            aria-describedby="diagram-canvas-help"
            tabIndex={-1}
            onPointerMove={(event) => {
              if (
                previewRevision !== null ||
                !flow?.viewportInitialized ||
                event.pointerType === "touch" ||
                !(event.target instanceof Element) ||
                event.target.closest(
                  ".react-flow__controls, [data-canvas-tools]",
                )
              ) {
                return;
              }
              const cursor = flow.screenToFlowPosition(
                { x: event.clientX, y: event.clientY },
                { snapToGrid: false },
              );
              const limit = diagramLimits.coordinateLimit;
              controllerRef.current?.updatePresence({
                cursor:
                  Math.abs(cursor.x) <= limit && Math.abs(cursor.y) <= limit
                    ? cursor
                    : null,
              });
            }}
            onPointerLeave={() =>
              controllerRef.current?.updatePresence({ cursor: null })
            }
            onKeyDown={(event) => {
              if (event.key === "F2" && previewRevision === null) {
                event.preventDefault();
                focusProperties();
              }
            }}
            className="relative min-h-[480px] flex-1 overflow-hidden rounded-panel border border-border-subtle bg-surface-app focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {liveDocument ? (
              <EdgeRouteContext.Provider value={routeContext}>
                <NodeResizeContext.Provider value={resizeContext}>
                  <ReactFlow<ParleyNode, ParleyEdge>
                    nodes={presentedNodes}
                    elevateNodesOnSelect={false}
                    edges={presentedEdges}
                    onSelectionChange={handlePresenceSelection}
                    nodeTypes={nodeTypes}
                    edgeTypes={parleyEdgeTypes}
                    connectionMode={ConnectionMode.Loose}
                    onNodesChange={handleNodesChange}
                    onEdgesChange={handleEdgesChange}
                    onConnect={handleConnect}
                    onMoveStart={() => beginGesture("move")}
                    onMoveEnd={() => endGesture("move")}
                    onNodeDragStart={() => beginGesture("node-drag")}
                    onNodeDragStop={handleNodeDragStop}
                    onSelectionDragStart={() => beginGesture("selection-drag")}
                    onSelectionDragStop={() => endGesture("selection-drag")}
                    onSelectionStart={() => beginGesture("selection")}
                    onSelectionEnd={() => endGesture("selection")}
                    onConnectStart={() => beginGesture("connect")}
                    onConnectEnd={() => endGesture("connect")}
                    onBeforeDelete={handleBeforeDelete}
                    onInit={setFlow}
                    className="parley-flow"
                    aria-label="Diagram canvas"
                    aria-describedby="diagram-canvas-help"
                    fitView
                    fitViewOptions={{ padding: 0.2, maxZoom: 1.2 }}
                    minZoom={0.2}
                    maxZoom={2}
                    nodesDraggable={canEdit}
                    nodesConnectable={canEdit}
                    elementsSelectable
                    edgesReconnectable={false}
                    deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
                  >
                    <Background
                      variant={BackgroundVariant.Dots}
                      gap={20}
                      size={1}
                      color="var(--color-border-subtle)"
                    />
                    <Controls showInteractive={false} position="bottom-left" />
                    <PresenceCursors participants={peers} />
                  </ReactFlow>
                </NodeResizeContext.Provider>
              </EdgeRouteContext.Provider>
            ) : (
              <div
                role="status"
                className="flex min-h-[480px] items-center justify-center p-6 text-center text-body text-text-secondary"
              >
                {status.kind === "connecting"
                  ? "Connecting to live diagram…"
                  : status.text}
              </div>
            )}
            {liveDocument && nodes.length === 0 ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                <p className="max-w-[360px] rounded-panel border border-border-subtle bg-surface-panel px-4 py-3 text-center text-body text-text-secondary">
                  Use Add element to start this diagram.
                </p>
              </div>
            ) : null}
            {previewRevision !== null ? (
              <div className="absolute inset-0 z-10">
                <DiagramRevisionPreview
                  key={previewRevision.id}
                  revision={previewRevision}
                  onClose={handlePreviewClose}
                />
              </div>
            ) : null}
            {previewRevision === null ? (
              <div
                data-canvas-tools
                className="pointer-events-none absolute right-2 bottom-6 left-12 z-[5] flex flex-wrap items-center justify-end gap-2"
              >
                {canEdit && selection.kind !== "none" ? (
                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    className="pointer-events-auto parley-button parley-button--secondary parley-button--auto"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Delete selected</span>
                  </button>
                ) : null}
                <EditorDisclosure
                  label="Canvas help"
                  above
                  onPointerDown={protectPropertyDraft}
                >
                  <p>
                    Drag to move or drag a node corner to resize. Drag between
                    handles on either side of a node to connect. Select a
                    connection and use its plus controls to add bend points;
                    drag a bend point to move it, or focus it and use the arrow
                    keys to adjust it and Delete or Backspace to remove it.
                    Select an element and press Delete to remove it or F2 for
                    properties.
                  </p>
                </EditorDisclosure>
              </div>
            ) : null}
          </div>

          <p id="diagram-canvas-help" className="sr-only">
            Select an element and press F2 for properties or Delete to remove
            it. Open Canvas help for editing gestures.
          </p>
        </div>

        {/* One always-mounted dialog host: a right dock when at least 560px of
            drawing width remains, a labeled modal sheet otherwise. Panels stay
            mounted across hide, panel changes and dock-sheet transitions. */}
        <dialog
          ref={inspectorDialogRef}
          id="diagram-inspector"
          aria-labelledby="diagram-inspector-heading"
          hidden={inspectorSurface === "closed"}
          onCancel={(event) => {
            event.preventDefault();
            dismissInspector("escape");
          }}
          className={
            inspectorSurface === "closed"
              ? "hidden"
              : inspectorSurface === "sheet"
                ? "parley-dialog fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none min-w-0 flex-col overflow-hidden rounded-none border-0 p-0"
                : "static m-0 flex h-full max-h-[calc(100vh-2rem)] min-h-0 w-full max-w-none min-w-0 flex-col overflow-hidden rounded-panel border border-border-subtle bg-surface-panel p-0 text-text-primary"
          }
        >
          <div className="flex shrink-0 flex-col gap-3 border-b border-border-subtle p-3">
            <div className="flex items-center justify-between gap-3">
              <h2
                id="diagram-inspector-heading"
                className="text-section text-text-primary"
              >
                {inspectorTriggerLabel}
              </h2>
              <button
                type="button"
                onPointerDown={() => {
                  suspendBlurCommitRef.current = true;
                }}
                onPointerUp={scheduleBlurSuppressionReset}
                onPointerCancel={scheduleBlurSuppressionReset}
                onClick={() =>
                  dismissInspector(
                    inspectorSurface === "sheet" ? "close-button" : "hide",
                  )
                }
                aria-label={
                  inspectorSurface === "sheet"
                    ? inspectorCloseLabel
                    : inspectorHideLabel
                }
                className="parley-button parley-button--secondary parley-button--auto shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>{inspectorSurface === "sheet" ? "Close" : "Hide"}</span>
              </button>
            </div>
            <label htmlFor="diagram-inspector-panel" className="block">
              <span className="parley-label">{inspectorPanelFieldLabel}</span>
              <select
                id="diagram-inspector-panel"
                ref={inspectorSelectorRef}
                className="parley-input mt-1 w-full min-w-0"
                value={inspectorPanel}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (isInspectorPanel(value)) {
                    handleInspectorPanelChange(value);
                  }
                }}
              >
                {inspectorPanelOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-3">
            <div
              className={
                inspectorPanel === "properties"
                  ? "flex min-w-0 flex-col"
                  : "hidden"
              }
            >
              <DiagramProperties
                selection={selection}
                confirmedDocument={confirmedDocument}
                locked={editingLocked}
                headingRef={propertiesHeadingRef}
                labelRef={propertyLabelRef}
                suspendBlurCommitRef={suspendBlurCommitRef}
                onEdit={handlePropertyEdit}
                onRoundingPreview={handleRoundingPreview}
                onReturn={() => canvasRef.current?.focus()}
                onDraftChange={handlePropertyDraftChange}
              />
            </div>
            {auth.user ? (
              <>
                <div
                  className={
                    inspectorPanel === "comments"
                      ? "flex min-w-0 flex-col"
                      : "hidden"
                  }
                >
                  <DiagramComments
                    workspaceId={workspaceId}
                    diagramId={diagramId}
                    userId={auth.user.id}
                    selection={selection}
                    confirmedDocument={confirmedDocument}
                    onSessionExpired={auth.expireSession}
                  />
                </div>
                <div
                  className={
                    inspectorPanel === "history"
                      ? "flex min-w-0 flex-col"
                      : "hidden"
                  }
                >
                  <DiagramHistory
                    workspaceId={workspaceId}
                    diagramId={diagramId}
                    userId={auth.user.id}
                    previewingRevisionId={previewRevision?.id ?? null}
                    pendingOperationCount={live?.pendingCount ?? 0}
                    recoveryUnconfirmedCount={
                      live?.recoveryUnconfirmedCount ?? 0
                    }
                    propertyDraftDirty={propertyDraftDirty}
                    headingRef={historyHeadingRef}
                    onPreviewChange={handleHistoryPreviewChange}
                    onSessionExpired={auth.expireSession}
                  />
                </div>
                <div
                  className={
                    inspectorPanel === "decisions"
                      ? "flex min-w-0 flex-col"
                      : "hidden"
                  }
                >
                  <DiagramDecisions
                    workspaceId={workspaceId}
                    diagramId={diagramId}
                    userId={auth.user.id}
                    visible={
                      inspectorSurface !== "closed" &&
                      inspectorPanel === "decisions"
                    }
                    previewingRevisionId={previewRevision?.id ?? null}
                    headingRef={decisionsHeadingRef}
                    onPreviewChange={handleDecisionsPreviewChange}
                    onSessionExpired={auth.expireSession}
                  />
                </div>
              </>
            ) : null}
          </div>
        </dialog>
      </div>

      <ConfirmDialog
        open={confirmExit}
        title="Discard unconfirmed changes?"
        description="Changes that are not confirmed will be lost when you leave this diagram."
        confirmLabel="Discard and leave"
        fallbackFocusRef={headingRef}
        onConfirm={handleConfirmExit}
        onCancel={() => {
          setConfirmExit(false);
          setPendingExitPath(null);
        }}
      />
    </section>
  );
}
