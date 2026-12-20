import {
  authLimits,
  type AddWorkspaceMemberRequest,
  type AddWorkspaceMemberResponse,
  type WorkspaceMember,
  type WorkspaceMembersResponse,
  type WorkspaceRole,
} from "@parley/shared";
import { apiRequest, type ApiResult } from "./client.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
    throw new Error("Invalid timestamp");
  }
  return value;
}

/** Narrows a member row from unknown; malformed bodies never reach UI state. */
function parseWorkspaceMember(value: unknown): WorkspaceMember {
  if (
    !isRecord(value) ||
    typeof value.userId !== "string" ||
    !UUID_PATTERN.test(value.userId) ||
    typeof value.email !== "string" ||
    value.email.length > authLimits.emailMaxLength ||
    !EMAIL_PATTERN.test(value.email) ||
    typeof value.displayName !== "string" ||
    value.displayName.trim().length < authLimits.displayNameMinLength ||
    value.displayName.trim().length > authLimits.displayNameMaxLength
  ) {
    throw new Error("Invalid workspace member");
  }

  return {
    userId: value.userId,
    email: value.email,
    displayName: value.displayName,
    role: parseWorkspaceRole(value.role),
    joinedAt: parseTimestamp(value.joinedAt),
  };
}

function parseMembersResponse(value: unknown): WorkspaceMembersResponse {
  if (!isRecord(value) || !Array.isArray(value.members)) {
    throw new Error("Invalid member list response");
  }
  return {
    members: value.members.map(parseWorkspaceMember),
  };
}

function parseMemberResponse(value: unknown): AddWorkspaceMemberResponse {
  if (!isRecord(value)) {
    throw new Error("Invalid member response");
  }
  return { member: parseWorkspaceMember(value.member) };
}

export function listMembers(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<ApiResult<WorkspaceMembersResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<WorkspaceMembersResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members`,
    init,
    parseMembersResponse,
    { expectedStatus: 200 },
  );
}

export function removeMember(
  workspaceId: string,
  userId: string,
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
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    init,
    () => undefined,
    { expectedStatus: 204 },
  );
}

export function addMember(
  workspaceId: string,
  input: AddWorkspaceMemberRequest,
  signal?: AbortSignal,
): Promise<ApiResult<AddWorkspaceMemberResponse>> {
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    // The server normalizes with trim + lowercase; send the same value so the
    // browser never displays a different address than the one stored.
    body: JSON.stringify({ email: input.email.trim().toLowerCase() }),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<AddWorkspaceMemberResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members`,
    init,
    parseMemberResponse,
    { expectedStatus: 201 },
  );
}
