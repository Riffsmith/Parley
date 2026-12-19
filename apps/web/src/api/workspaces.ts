import {
  workspaceLimits,
  type CreateWorkspaceRequest,
  type RenameWorkspaceRequest,
  type WorkspaceListResponse,
  type WorkspaceResponse,
  type WorkspaceRole,
  type WorkspaceSummary,
} from "@parley/shared";
import { apiRequest, type ApiResult } from "./client.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseWorkspaceRole(value: unknown): WorkspaceRole {
  if (value === "owner" || value === "member") {
    return value;
  }
  throw new Error("Invalid workspace role");
}

function parseTimestamp(value: unknown): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new Error("Invalid workspace timestamp");
  }
  return value;
}

function parseWorkspaceSummary(value: unknown): WorkspaceSummary {
  if (!isRecord(value)) {
    throw new Error("Invalid workspace summary");
  }
  if (
    typeof value.id !== "string" ||
    !UUID_PATTERN.test(value.id) ||
    typeof value.ownerId !== "string" ||
    !UUID_PATTERN.test(value.ownerId) ||
    typeof value.name !== "string" ||
    value.name.trim().length < workspaceLimits.nameMinLength ||
    value.name.length > workspaceLimits.nameMaxLength
  ) {
    throw new Error("Invalid workspace summary");
  }

  return {
    id: value.id,
    name: value.name,
    ownerId: value.ownerId,
    role: parseWorkspaceRole(value.role),
    createdAt: parseTimestamp(value.createdAt),
    updatedAt: parseTimestamp(value.updatedAt),
  };
}

function parseWorkspaceListResponse(value: unknown): WorkspaceListResponse {
  if (!isRecord(value) || !Array.isArray(value.workspaces)) {
    throw new Error("Invalid workspace list response");
  }
  return {
    workspaces: value.workspaces.map(parseWorkspaceSummary),
  };
}

function parseWorkspaceResponse(
  value: unknown,
  expectedWorkspaceId?: string,
): WorkspaceResponse {
  if (!isRecord(value)) {
    throw new Error("Invalid workspace response");
  }
  const workspace = parseWorkspaceSummary(value.workspace);
  if (
    expectedWorkspaceId !== undefined &&
    workspace.id !== expectedWorkspaceId
  ) {
    throw new Error("Workspace response does not match the request");
  }
  return { workspace };
}

export function listWorkspaces(
  signal?: AbortSignal,
): Promise<ApiResult<WorkspaceListResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<WorkspaceListResponse>(
    "/api/workspaces",
    init,
    parseWorkspaceListResponse,
    { expectedStatus: 200 },
  );
}

export function createWorkspace(
  input: CreateWorkspaceRequest,
  signal?: AbortSignal,
): Promise<ApiResult<WorkspaceResponse>> {
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ name: input.name.trim() }),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<WorkspaceResponse>(
    "/api/workspaces",
    init,
    parseWorkspaceResponse,
    { expectedStatus: 201 },
  );
}

export function renameWorkspace(
  workspaceId: string,
  input: RenameWorkspaceRequest,
  signal?: AbortSignal,
): Promise<ApiResult<WorkspaceResponse>> {
  const init: RequestInit = {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ name: input.name.trim() }),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<WorkspaceResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}`,
    init,
    (value: unknown) => parseWorkspaceResponse(value, workspaceId),
    { expectedStatus: 200 },
  );
}

export function deleteWorkspace(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<ApiResult<void>> {
  const init: RequestInit = {
    method: "DELETE",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    // The origin guard requires JSON content type on unsafe methods; an empty
    // JSON object keeps the DELETE body valid JSON.
    body: JSON.stringify({}),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<void>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}`,
    init,
    () => undefined,
    { expectedStatus: 204 },
  );
}

export function getWorkspace(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<ApiResult<WorkspaceResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<WorkspaceResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}`,
    init,
    (value: unknown) => parseWorkspaceResponse(value, workspaceId),
    { expectedStatus: 200 },
  );
}
