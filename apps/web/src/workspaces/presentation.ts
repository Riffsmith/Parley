import type { WorkspaceRole } from "@parley/shared";
import type { ApiError } from "../api/client.ts";

export function workspaceRoleLabel(role: WorkspaceRole): string {
  return role === "owner" ? "Owned by you" : "Shared with you";
}

export function formatWorkspaceUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Date unavailable";
  }
  const formatted = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
  return `${formatted} UTC`;
}

export function workspaceErrorMessage(error: ApiError): string {
  if (error.status === 400) {
    return "This workspace link is invalid.";
  }
  if (error.status === 404) {
    return "Workspace not found or you do not have access.";
  }
  return error.message;
}

export function memberRoleLabel(role: WorkspaceRole): string {
  return role === "owner" ? "Owner" : "Member";
}

/** Only the workspace owner may add members; everyone else sees the list. */
export function canAddMembers(role: WorkspaceRole): boolean {
  return role === "owner";
}

/**
 * Workspace and diagram names are owner-managed metadata. The repository has
 * no separate diagram metadata role, so both renames are workspace-owner-only.
 */
export function canRenameWorkspace(role: WorkspaceRole): boolean {
  return role === "owner";
}

export function canRenameDiagram(role: WorkspaceRole): boolean {
  return role === "owner";
}

/** Diagram deletion is owner-only, matching rename and membership management. */
export function canDeleteDiagram(role: WorkspaceRole): boolean {
  return role === "owner";
}

/** Permanent workspace deletion is owner-only, like the other management actions. */
export function canDeleteWorkspace(role: WorkspaceRole): boolean {
  return role === "owner";
}

/**
 * Only the owner can remove a regular member. The owner row is never eligible,
 * and a regular member sees no management action anywhere in the list.
 */
export function canRemoveWorkspaceMember(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole,
): boolean {
  return actorRole === "owner" && targetRole === "member";
}

/** Retry is only meaningful for transport failures and server errors. */
export function isRetryableError(error: ApiError): boolean {
  return error.status === 0 || error.status >= 500;
}

export function diagramErrorMessage(error: ApiError): string {
  if (error.status === 400) {
    return "This diagram link is invalid.";
  }
  if (error.status === 404) {
    return "Diagram not found or you do not have access.";
  }
  return error.message;
}

/**
 * Section list failures never disclose workspace existence beyond what the
 * loaded workspace detail already revealed; other codes keep the sanitized
 * client/server message.
 */
function resourceListErrorMessage(error: ApiError): string {
  if (error.status === 400) {
    return "This workspace link is invalid.";
  }
  if (error.status === 404) {
    return "Workspace not found or you do not have access.";
  }
  return error.message;
}

export function diagramListErrorMessage(error: ApiError): string {
  return resourceListErrorMessage(error);
}

export function memberListErrorMessage(error: ApiError): string {
  return resourceListErrorMessage(error);
}
