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
  | "api-service";

export type DiagramShapeVariant = "rectangle" | "ellipse";

export type DiagramNode = {
  id: string;
  type: DiagramNodeType;
  position: { x: number; y: number };
  label: string;
  shape?: DiagramShapeVariant;
  colorToken?: string;
};

export type DiagramEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
  colorToken?: string;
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

type DiagramOperationPayloads = {
  "node.create": { node: DiagramNode };
  "node.move": { id: string; position: DiagramNode["position"] };
  "node.patch": {
    id: string;
    changes: Partial<Pick<DiagramNode, "label" | "shape">> & {
      colorToken?: string | null;
    };
  };
  "node.delete": { id: string };
  "edge.create": { edge: DiagramEdge };
  "edge.patch": {
    id: string;
    changes: { label?: string | null; colorToken?: string | null };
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
