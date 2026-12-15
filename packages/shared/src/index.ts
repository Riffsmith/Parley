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

export type DiagramListResponse = {
  diagrams: DiagramSummary[];
};

export type DiagramResponse = {
  diagram: DiagramDetail;
};
