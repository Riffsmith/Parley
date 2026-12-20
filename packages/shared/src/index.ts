export const projectName = "Parley";

/**
 * Browser-safe authentication contract shared by the web and API packages.
 * The API imports these types only (its runtime validation lives in
 * apps/api/src/auth/validation.ts because Node runs server sources directly).
 */
export const authLimits = {
  emailMaxLength: 254,
  displayNameMinLength: 1,
  displayNameMaxLength: 80,
  passwordMinLength: 8,
  passwordMaxLength: 128,
} as const;

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
};

export type AuthSessionResponse = {
  user: AuthUser;
};

export type RegisterRequest = {
  email: string;
  displayName: string;
  password: string;
};

export type LoginRequest = {
  email: string;
  password: string;
};

export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string>;
  };
};

/**
 * Browser-safe workspace, membership and diagram contracts shared by the web
 * and API packages (S2A). Runtime validation for the API lives in the API
 * package because Node executes server sources directly.
 */
export const workspaceLimits = {
  nameMinLength: 1,
  nameMaxLength: 120,
} as const;

export const diagramLimits = {
  nameMinLength: 1,
  nameMaxLength: 120,
  // Save-document bounds. They keep persisted documents small enough for one
  // JSONB write and reject malformed client graphs before PostgreSQL sees them.
  maxNodes: 500,
  maxEdges: 1000,
  elementIdMaxLength: 128,
  labelMaxLength: 200,
  colorTokenMaxLength: 32,
  // Node coordinates are finite and inside this inclusive range. Diagrams may
  // place elements at negative coordinates, so the range is symmetric.
  coordinateLimit: 1_000_000,
  // Optional persisted node geometry. Older documents omit size and render at
  // the default box; resized nodes store only canonical width and height.
  nodeDefaultWidth: 160,
  nodeDefaultHeight: 56,
  nodeMinWidth: 96,
  nodeMinHeight: 44,
  nodeMaxWidth: 2_000,
  nodeMaxHeight: 2_000,
  // Bounded corner rounding scale for shape outlines; 0 is sharp.
  cornerRoundingMin: 0,
  cornerRoundingMax: 100,
  // Manual connection routes store a bounded ordered list of bend points.
  maxBendPoints: 32,
  // PostgreSQL integer maximum minus one, leaving room for the next version.
  maxExpectedVersion: 2_147_483_646,
} as const;

export type WorkspaceRole = "owner" | "member";

export type WorkspaceSummary = {
  id: string;
  name: string;
  ownerId: string;
  role: WorkspaceRole;
  createdAt: string;
  updatedAt: string;
};

export type WorkspaceMember = {
  userId: string;
  email: string;
  displayName: string;
  role: WorkspaceRole;
  joinedAt: string;
};

export type CreateWorkspaceRequest = {
  name: string;
};

export type RenameWorkspaceRequest = {
  name: string;
};

export type WorkspaceListResponse = {
  workspaces: WorkspaceSummary[];
};

export type WorkspaceResponse = {
  workspace: WorkspaceSummary;
};

export type WorkspaceMembersResponse = {
  members: WorkspaceMember[];
};

export type AddWorkspaceMemberRequest = {
  email: string;
};

export type AddWorkspaceMemberResponse = {
  member: WorkspaceMember;
};

export type DiagramNodeType =
  | "shape"
  | "text"
  | "router"
  | "switch"
  | "firewall"
  | "server"
  | "database"
  | "api-service"
  | "client"
  | "load-balancer"
  | "component"
  | "queue"
  | "worker";

export type DiagramShapeVariant =
  "rectangle" | "ellipse" | "diamond" | "parallelogram";

export type DiagramNodeSize = {
  width: number;
  height: number;
};

export const shapeFillPresets = [
  "accent",
  "success",
  "warning",
  "danger",
  "text-secondary",
] as const;

export type DiagramShapeFill =
  "none" | (typeof shapeFillPresets)[number] | `#${string}`;

export function isShapeFill(value: unknown): value is DiagramShapeFill {
  return (
    typeof value === "string" &&
    (value === "none" ||
      shapeFillPresets.some((preset) => preset === value) ||
      (value.length === 7 && /^#[0-9A-F]{6}$/.test(value)))
  );
}

export type DiagramNode = {
  id: string;
  type: DiagramNodeType;
  position: { x: number; y: number };
  label: string;
  shape?: DiagramShapeVariant;
  /** Preset color token or canonical uppercase #RRGGBB custom border color. */
  colorToken?: string;
  size?: DiagramNodeSize;
  /** 0-100 corner rounding for Rectangle, Diamond and Parallelogram. */
  cornerRounding?: number;
  fill?: DiagramShapeFill;
};

export type DiagramEdgeSide = "left" | "right";

export function isDiagramEdgeSide(value: unknown): value is DiagramEdgeSide {
  return value === "left" || value === "right";
}

export const diagramEdgeDefaults = {
  sourceSide: "right",
  targetSide: "left",
} as const satisfies Record<"sourceSide" | "targetSide", DiagramEdgeSide>;

export type DiagramEdgeArrowhead = "none" | "arrow";

/** One manual bend point in diagram coordinates. */
export type DiagramBendPoint = {
  x: number;
  y: number;
};

export type DiagramEdge = {
  id: string;
  source: string;
  target: string;
  sourceSide?: DiagramEdgeSide;
  targetSide?: DiagramEdgeSide;
  label?: string;
  /** Preset color token only; connections do not accept custom colors. */
  colorToken?: string;
  /** Optional arrowhead at the source endpoint; absent means none. */
  startArrowhead?: DiagramEdgeArrowhead;
  /** Optional arrowhead at the target endpoint; absent means none. */
  endArrowhead?: DiagramEdgeArrowhead;
  /** Optional ordered manual route; absent keeps the automatic curve. */
  bendPoints?: DiagramBendPoint[];
};

export type DiagramDocument = {
  schemaVersion: 1;
  version: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
};

export type DiagramSummary = {
  id: string;
  workspaceId: string;
  name: string;
  createdBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type DiagramDetail = DiagramSummary & {
  document: DiagramDocument;
};

export type CreateDiagramRequest = {
  name: string;
};

export type RenameDiagramRequest = {
  name: string;
};

/**
 * Full-document save. `document.version` is the last committed version the
 * client loaded and acts as the optimistic concurrency token; it must equal
 * the stored row version. The server never trusts it as the next version and
 * commits version + 1 in both the row and the returned document.
 */
export type SaveDiagramRequest = {
  document: DiagramDocument;
};

export type DiagramListResponse = {
  diagrams: DiagramSummary[];
};

export type DiagramResponse = {
  diagram: DiagramDetail;
};

/**
 * Browser-safe contextual comment contract (S8A). Comment threads are durable
 * relational records scoped to one diagram and anchored to one node or edge
 * of its current graph; they are separate from diagram JSONB, operation
 * receipts and presence. The API validates every request at runtime; these
 * types describe the HTTP payloads for the web client.
 */
export const commentLimits = {
  bodyMinLength: 1,
  bodyMaxLength: 2000,
  maxThreadsPerDiagram: 200,
  maxRepliesPerThread: 200,
  // Mirrors diagramLimits.elementIdMaxLength: anchors reference graph IDs.
  anchorIdMaxLength: 128,
} as const;

export type CommentAnchorKind = "node" | "edge";

export type CommentAuthor = {
  id: string;
  displayName: string;
};

/**
 * The element a thread is anchored to. kind/id are the live graph identity;
 * label snapshots the element's label when the thread was created so a
 * deleted anchor's discussion stays identifiable ("last known label").
 */
export type CommentAnchor = {
  kind: CommentAnchorKind;
  id: string;
  label: string;
};

export type ThreadReply = {
  id: string;
  threadId: string;
  author: CommentAuthor;
  body: string;
  createdAt: string;
};

export type CommentThread = {
  id: string;
  diagramId: string;
  anchor: CommentAnchor;
  /**
   * False once the anchored element no longer exists in the diagram's current
   * graph. The thread, its replies and its resolution always remain readable.
   */
  anchorAvailable: boolean;
  author: CommentAuthor;
  body: string;
  resolvedAt: string | null;
  // The resolver's user id (not a CommentAuthor): the interface shows a
  // resolved badge from resolvedAt and does not need the resolver's name.
  resolvedBy: string | null;
  createdAt: string;
  replies: ThreadReply[];
};

export type CommentThreadListResponse = {
  threads: CommentThread[];
};

export type CreateCommentThreadRequest = {
  anchorKind: CommentAnchorKind;
  anchorId: string;
  body: string;
};

export type CommentThreadResponse = {
  thread: CommentThread;
};

export type CreateThreadReplyRequest = {
  body: string;
};

export type ThreadReplyResponse = {
  reply: ThreadReply;
};

/**
 * Browser-safe named revision contract (S9A). A revision is an immutable
 * snapshot of one diagram's committed document at a single committed version,
 * captured under the shared diagram write lock; later graph edits can never
 * mutate a stored revision. The API validates every request at runtime; these
 * types describe the HTTP payloads for the web client.
 */
export const revisionLimits = {
  nameMinLength: 1,
  nameMaxLength: 120,
  // Mirrors the comments per-diagram bound: one unpaginated list response.
  maxRevisionsPerDiagram: 200,
} as const;

/** The account that captured a revision; email is never included. */
export type RevisionAuthor = {
  id: string;
  displayName: string;
};

/**
 * List metadata: everything the history list needs without the JSONB body.
 * `sourceVersion` is the committed diagram version the snapshot captured and
 * always equals `document.version` on the detail payload.
 */
export type DiagramRevisionSummary = {
  id: string;
  diagramId: string;
  name: string;
  sourceVersion: number;
  author: RevisionAuthor;
  createdAt: string;
};

export type DiagramRevisionDetail = DiagramRevisionSummary & {
  document: DiagramDocument;
};

export type CreateRevisionRequest = {
  name: string;
};

export type DiagramRevisionListResponse = {
  revisions: DiagramRevisionSummary[];
};

export type DiagramRevisionResponse = {
  revision: DiagramRevisionDetail;
};

/**
 * Browser-safe decision-note contract (S10A). A decision note is a durable
 * record scoped to one diagram with a server-derived author and timestamp and
 * an optional link to an immutable revision of that same diagram. Notes never
 * write to the diagram document, its version or a revision snapshot. The API
 * validates every request at runtime; these types describe the HTTP payloads
 * for the web client.
 */
export const decisionLimits = {
  titleMinLength: 1,
  titleMaxLength: 120,
  explanationMinLength: 1,
  explanationMaxLength: 2000,
  // Mirrors the comments/revisions per-diagram bound: one unpaginated list.
  maxDecisionsPerDiagram: 200,
} as const;

/** The account that recorded a decision; email is never included. */
export type DecisionAuthor = {
  id: string;
  displayName: string;
};

/**
 * The optional linked revision, reduced to what a decision list needs to show
 * the reference and open its existing read-only revision view. The snapshot
 * document is never embedded in a decision response.
 */
export type DecisionRevisionReference = {
  id: string;
  name: string;
  sourceVersion: number;
};

export type DiagramDecision = {
  id: string;
  diagramId: string;
  title: string;
  explanation: string;
  author: DecisionAuthor;
  revision: DecisionRevisionReference | null;
  createdAt: string;
};

export type CreateDiagramDecisionRequest = {
  title: string;
  explanation: string;
  /** Optional revision of the same diagram; omit or null for no link. */
  revisionId?: string | null;
};

export type DiagramDecisionListResponse = {
  decisions: DiagramDecision[];
};

export type DiagramDecisionResponse = {
  decision: DiagramDecision;
};

type DiagramOperationPayloads = {
  "node.create": { node: DiagramNode };
  "node.move": { id: string; position: DiagramNode["position"] };
  "node.patch": {
    id: string;
    changes: Partial<
      Pick<DiagramNode, "label" | "shape" | "position" | "size">
    > & {
      colorToken?: string | null;
      cornerRounding?: number | null;
      fill?: DiagramShapeFill | null;
    };
  };
  "node.delete": { id: string };
  "edge.create": { edge: DiagramEdge };
  "edge.patch": {
    id: string;
    changes: {
      label?: string | null;
      colorToken?: string | null;
      startArrowhead?: DiagramEdgeArrowhead | null;
      endArrowhead?: DiagramEdgeArrowhead | null;
      /** Provide an ordered list to replace the route; null clears it. */
      bendPoints?: DiagramBendPoint[] | null;
    };
  };
  "edge.delete": { id: string };
};

export type DiagramOperation = {
  [Kind in keyof DiagramOperationPayloads]: {
    opId: string;
    kind: Kind;
    payload: DiagramOperationPayloads[Kind];
  };
}[keyof DiagramOperationPayloads];

export type DiagramOperationReceipt = {
  operation: DiagramOperation;
  version: number;
};

export type DiagramOperationOutcome = {
  receipt: DiagramOperationReceipt;
  replayed: boolean;
};

/**
 * Browser-safe realtime transport contract (S5B). The API validates every
 * incoming frame at runtime; these types describe the wire messages for the
 * live editor client, including ephemeral presence.
 */
export const realtimeLimits = {
  maxFrameBytes: 64 * 1024,
} as const;

export type RealtimeErrorCode =
  | "INVALID_MESSAGE"
  | "INVALID_OPERATION"
  | "NOT_JOINED"
  | "NOT_FOUND"
  | "CONFLICT"
  | "DELETED"
  | "ACCESS_REVOKED"
  | "UNAUTHENTICATED"
  | "INTERNAL_ERROR";

export type RealtimeJoinMessage = {
  type: "join";
  workspaceId: string;
  diagramId: string;
};

export type RealtimeLeaveMessage = {
  type: "leave";
};

export type RealtimeOperationMessage = {
  type: "operation";
  operation: DiagramOperation;
};

export type PresenceState = {
  cursor: { x: number; y: number } | null;
  nodeIds: string[];
  edgeIds: string[];
};

export type Participant = PresenceState & {
  connectionId: string;
  userId: string;
  displayName: string;
};

export type RealtimePresenceMessage = { type: "presence" } & PresenceState;

export type RealtimeParticipantMessage =
  | {
      type: "participants";
      diagramId: string;
      selfConnectionId: string;
      participants: Participant[];
    }
  | { type: "participant"; diagramId: string; participant: Participant }
  | { type: "participant-left"; diagramId: string; connectionId: string };

export type RealtimeClientMessage =
  | RealtimeJoinMessage
  | RealtimeLeaveMessage
  | RealtimeOperationMessage
  | RealtimePresenceMessage;

export type RealtimeSnapshotMessage = {
  type: "snapshot";
  workspaceId: string;
  diagramId: string;
  version: number;
  document: DiagramDocument;
};

export type RealtimeAckMessage = {
  type: "ack";
  opId: string;
  receipt: DiagramOperationReceipt;
  replayed: boolean;
};

export type RealtimeBroadcastMessage = {
  type: "broadcast";
  opId: string;
  version: number;
  operation: DiagramOperation;
};

export type RealtimeErrorMessage = {
  type: "error";
  opId: string | null;
  error: {
    code: RealtimeErrorCode;
    message: string;
  };
};

export type RealtimeServerMessage =
  | RealtimeSnapshotMessage
  | RealtimeAckMessage
  | RealtimeBroadcastMessage
  | RealtimeErrorMessage
  | RealtimeParticipantMessage;
