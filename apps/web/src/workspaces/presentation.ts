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
