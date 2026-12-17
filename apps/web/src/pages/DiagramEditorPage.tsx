import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { AlertTriangle, ArrowLeft, Trash2 } from "lucide-react";
import {
  Background,
  BackgroundVariant,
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
  type DiagramDocument,
  type DiagramRevisionDetail,
  type Participant,
  type WorkspaceSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { FormAlert } from "../components/FormAlert.tsx";
import {
  ParticipantList,
  PresenceCursors,
  presenceColor,
} from "../diagrams/DiagramPresence.tsx";
import { DiagramComments } from "../diagrams/DiagramComments.tsx";
import { DiagramDecisions } from "../diagrams/DiagramDecisions.tsx";
import { DiagramHistory } from "../diagrams/DiagramHistory.tsx";
import { DiagramProperties } from "../diagrams/DiagramProperties.tsx";
import { DiagramRevisionPreview } from "../diagrams/DiagramRevisionPreview.tsx";
import { ParleyCanvasNode } from "../diagrams/ParleyCanvasNode.tsx";
import { nodeResizeIntent, type NodeGeometry } from "../diagrams/nodeResize.ts";
import { NodeResizeContext } from "../diagrams/nodeResizeContext.ts";
import {
  createEdgeId,
  createNodeId,
  toFlow,
  type FlowDiagram,
  type ParleyEdge,
  type ParleyNode,
} from "../diagrams/document.ts";
import {
  deletionIntents,
  edgeCreateIntent,
  edgePropertyIntent,
  moveIntents,
  nodeCreateIntent,
  nodePropertyIntent,
} from "../diagrams/intents.ts";
import { LiveDiagramEditor } from "../diagrams/liveEditor.ts";
import { describeLiveStatus } from "../diagrams/livePresentation.ts";
import {
  diagramSelection,
  type PropertyEdit,
  type PropertyTarget,
} from "../diagrams/properties.ts";
import {
  createStencilNode,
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
  const { navigate, route, setNavigationGuard } = useRouter();
  const { getWorkspace, getDiagram } = useWorkspaces();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const propertiesHeadingRef = useRef<HTMLHeadingElement>(null);
  const propertyLabelRef = useRef<HTMLTextAreaElement>(null);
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
  const [propertyDraftDirty, setPropertyDraftDirty] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<
    "properties" | "comments" | "history" | "decisions"
  >("properties");
  const [previewRevision, setPreviewRevision] =
    useState<DiagramRevisionDetail | null>(null);
  const pendingPropertyFocusRef = useRef(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [pendingExitPath, setPendingExitPath] = useState<RoutePath | null>(
    null,
  );
  const { nodes, edges } = flowDraft;

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeUserIdRef.current = auth.user?.id ?? null;
  }, [auth.user?.id]);

  // A saved-revision preview belongs to one diagram/account scope. Opening or
  // closing it never replaces the live graph or disturbs the live connection.
  useEffect(() => {
    setPreviewRevision(null);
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
    setPropertyDraftDirty(false);
    setPreviewRevision(null);
    setConfirmExit(false);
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
  }, [getDiagram, getWorkspace, reloadGeneration, workspaceId, diagramId]);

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

  const canEdit = live?.canEdit ?? false;
  const confirmedDocument = live?.confirmed?.document ?? null;
  const editingLocked = !canEdit;
  const status = describeLiveStatus(live);
  const selection = useMemo(() => diagramSelection(flowDraft), [flowDraft]);
  const hasPendingWork =
    (live?.pendingCount ?? 0) > 0 ||
    (live?.recoveryUnconfirmedCount ?? 0) > 0 ||
    propertyDraftDirty;

  const handleNodeResizeEnd = useCallback(
    (nodeId: string, geometry: NodeGeometry) => {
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
    },
    [canEdit, liveDocument, previewRevision],
  );
  const resizeContext = useMemo(
    () => ({
      canResize: canEdit && previewRevision === null,
      onResizeEnd: handleNodeResizeEnd,
    }),
    [canEdit, handleNodeResizeEnd, previewRevision],
  );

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
        const color = remoteSelection.nodeColors.get(node.id);
        return color
          ? {
              ...node,
              style: { ...node.style, boxShadow: `0 0 0 3px ${color}` },
            }
          : node;
      }),
    [nodes, remoteSelection],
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
    const edge = {
      id: createEdgeId(),
      source: connection.source,
      target: connection.target,
    };
    controllerRef.current.enqueue(edgeCreateIntent(edge));
  }

  function handleNodeDragStop(
    _event: unknown,
    node: ParleyNode,
    draggedNodes: ParleyNode[],
  ): void {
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
  }

  function requestDeletion(
    nodeIds: Iterable<string>,
    edgeIds: Iterable<string>,
  ): void {
    if (!canEdit || !controllerRef.current) {
      return;
    }
    const intents = deletionIntents(
      flowDraft.nodes,
      flowDraft.edges,
      new Set(nodeIds),
      new Set(edgeIds),
    );
    if (intents.length > 0) {
      controllerRef.current.enqueueAll(intents);
    }
  }

  function handleDeleteSelected(): void {
    const nodeIds = new Set(
      nodes.filter((node) => node.selected).map((node) => node.id),
    );
    const edgeIds = new Set(
      edges.filter((edge) => edge.selected).map((edge) => edge.id),
    );
    if (nodeIds.size === 0 && edgeIds.size === 0) {
      return;
    }
    requestDeletion(nodeIds, edgeIds);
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
    stencil: (typeof stencils)[keyof typeof stencils],
  ): void {
    const canvas = canvasRef.current;
    if (
      !canEdit ||
      !controllerRef.current ||
      !flow?.viewportInitialized ||
      !canvas ||
      stencilLimitReached(liveDocument?.nodes.length ?? 0)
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
      liveDocument?.nodes.length ?? 0,
      flow.screenToFlowPosition,
    );
    setPlacementError(position === null);
    if (position !== null) {
      const id = createNodeId();
      const node = createStencilNode(stencil, position, id);
      controllerRef.current.enqueue(nodeCreateIntent(node));
    }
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
   * F2 opens Properties even when the Comments inspector tab is showing. The
   * hidden panel becomes visible first, then the caret moves in an effect
   * once the field is focusable again.
   */
  function focusProperties(): void {
    if (inspectorTab !== "properties") {
      pendingPropertyFocusRef.current = true;
      setInspectorTab("properties");
      return;
    }
    focusPropertyField();
  }

  useEffect(() => {
    if (inspectorTab === "properties" && pendingPropertyFocusRef.current) {
      pendingPropertyFocusRef.current = false;
      focusPropertyField();
    }
    // Only a tab change into Properties completes the deferred focus.
  }, [inspectorTab]);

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

  const handlePreviewChange = useCallback(
    (revision: DiagramRevisionDetail | null) => {
      setPreviewRevision(revision);
    },
    [],
  );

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

  if (live?.sessionExpired) {
    return null;
  }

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
              Version {live?.confirmedVersion ?? "…"}
              {diagramUpdatedAt
                ? ` · Updated ${formatWorkspaceUpdatedAt(diagramUpdatedAt)}`
                : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {auth.user ? (
            <ParticipantList
              participants={participants}
              userId={auth.user.id}
            />
          ) : null}
          <button
            type="button"
            onClick={handleDeleteSelected}
            disabled={editingLocked || selection.kind === "none"}
            className="parley-button parley-button--secondary parley-button--auto"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>Delete selected</span>
          </button>
          <div className="flex items-center gap-2">
            <p
              id="diagram-live-status"
              role="status"
              aria-live="polite"
              aria-busy={
                status.kind === "connecting" || status.kind === "saving"
              }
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
        </div>
      </div>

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

      <div className="mt-3 grid min-w-0 flex-1 gap-3 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_15rem] lg:grid-rows-[minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col lg:min-h-0">
          <div
            ref={canvasRef}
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
                event.target.closest(".react-flow__controls")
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
              <NodeResizeContext.Provider value={resizeContext}>
                <ReactFlow<ParleyNode, ParleyEdge>
                  nodes={presentedNodes}
                  edges={presentedEdges}
                  onSelectionChange={handlePresenceSelection}
                  nodeTypes={nodeTypes}
                  onNodesChange={handleNodesChange}
                  onEdgesChange={handleEdgesChange}
                  onConnect={handleConnect}
                  onNodeDragStop={handleNodeDragStop}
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
                  Choose an element from the palette to start this diagram.
                </p>
              </div>
            ) : null}
            {previewRevision !== null ? (
              <div className="absolute inset-0 z-10">
                <DiagramRevisionPreview
                  key={previewRevision.id}
                  revision={previewRevision}
                  onClose={() => handlePreviewChange(null)}
                />
              </div>
            ) : null}
          </div>

          <p
            id="diagram-canvas-help"
            className="mt-2 text-helper text-text-secondary"
          >
            Drag to move or drag a node corner to resize. Drag from a node
            handle to connect. Select an element and press Delete to remove it
            or F2 to edit its properties.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-3 lg:h-full lg:min-h-0">
          <div
            role="group"
            aria-label="Inspector panels"
            className="inline-flex max-w-full flex-wrap self-start rounded-control border border-border-subtle bg-surface-muted p-0.5"
          >
            <button
              type="button"
              aria-pressed={inspectorTab === "properties"}
              onClick={() => setInspectorTab("properties")}
              className={`min-h-7 rounded-[4px] px-2 text-helper font-medium ${
                inspectorTab === "properties"
                  ? "bg-surface-panel text-text-primary"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Properties
            </button>
            <button
              type="button"
              aria-pressed={inspectorTab === "comments"}
              onClick={() => setInspectorTab("comments")}
              className={`min-h-7 rounded-[4px] px-2 text-helper font-medium ${
                inspectorTab === "comments"
                  ? "bg-surface-panel text-text-primary"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Comments
            </button>
            <button
              type="button"
              aria-pressed={inspectorTab === "history"}
              onClick={() => setInspectorTab("history")}
              className={`min-h-7 rounded-[4px] px-2 text-helper font-medium ${
                inspectorTab === "history"
                  ? "bg-surface-panel text-text-primary"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              History
            </button>
            <button
              type="button"
              aria-pressed={inspectorTab === "decisions"}
              onClick={() => setInspectorTab("decisions")}
              className={`min-h-7 rounded-[4px] px-2 text-helper font-medium ${
                inspectorTab === "decisions"
                  ? "bg-surface-panel text-text-primary"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              Decisions
            </button>
          </div>
          {/* All inspector panels stay mounted so an uncommitted Properties
              label draft survives peeking at Comments, History or Decisions,
              and the History list keeps its selection; inactive panels are
              removed from display and tab order. */}
          <div
            className={
              inspectorTab === "properties"
                ? "flex min-h-0 min-w-0 flex-col"
                : "hidden"
            }
          >
            <DiagramProperties
              selection={selection}
              confirmedDocument={confirmedDocument}
              locked={editingLocked}
              headingRef={propertiesHeadingRef}
              labelRef={propertyLabelRef}
              onEdit={handlePropertyEdit}
              onReturn={() => canvasRef.current?.focus()}
              onDraftChange={handlePropertyDraftChange}
            />
          </div>
          {auth.user ? (
            <>
              <div
                className={
                  inspectorTab === "comments"
                    ? "flex min-h-0 min-w-0 flex-1 flex-col"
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
                  inspectorTab === "history"
                    ? "flex min-h-0 min-w-0 flex-1 flex-col"
                    : "hidden"
                }
              >
                <DiagramHistory
                  workspaceId={workspaceId}
                  diagramId={diagramId}
                  userId={auth.user.id}
                  previewingRevisionId={previewRevision?.id ?? null}
                  pendingOperationCount={live?.pendingCount ?? 0}
                  recoveryUnconfirmedCount={live?.recoveryUnconfirmedCount ?? 0}
                  propertyDraftDirty={propertyDraftDirty}
                  onPreviewChange={handlePreviewChange}
                  onSessionExpired={auth.expireSession}
                />
              </div>
              <div
                className={
                  inspectorTab === "decisions"
                    ? "flex min-h-0 min-w-0 flex-1 flex-col"
                    : "hidden"
                }
              >
                <DiagramDecisions
                  workspaceId={workspaceId}
                  diagramId={diagramId}
                  userId={auth.user.id}
                  visible={inspectorTab === "decisions"}
                  previewingRevisionId={previewRevision?.id ?? null}
                  onPreviewChange={handlePreviewChange}
                  onSessionExpired={auth.expireSession}
                />
              </div>
            </>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={confirmExit}
        title="Discard unconfirmed changes?"
        description="Changes that are not confirmed will be lost when you leave this diagram."
        confirmLabel="Discard and leave"
        onConfirm={handleConfirmExit}
        onCancel={() => {
          setConfirmExit(false);
          setPendingExitPath(null);
        }}
      />
    </section>
  );
}
