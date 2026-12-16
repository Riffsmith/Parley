import type { ApiError } from "../api/client.ts";

/**
 * Save feedback stays actionable and never claims a save without a committed
 * 200 response. Conflict copy is handled by the conflict panel, not here.
 */
export function saveFailureMessage(error: ApiError): string {
  if (error.code === "CLIENT_VALIDATION") {
    return `${error.message} Your changes are still here.`;
  }
  if (error.status === 409 || error.code === "VERSION_CONFLICT") {
    return "This diagram changed elsewhere. Your changes were not saved.";
  }
  if (error.status === 400 || error.code === "VALIDATION_ERROR") {
    return "This diagram could not be saved because part of it is invalid. Your changes are still here.";
  }
  if (error.status === 413 || error.code === "PAYLOAD_TOO_LARGE") {
    return "This diagram is too large to save. Remove some elements and try again.";
  }
  if (error.status === 404) {
    return "Diagram not found or you no longer have access. Your changes are still here. Return to your workspaces to continue.";
  }
  if (error.status === 401) {
    return "Sign in to continue.";
  }
  if (error.status === 0 && error.code === "NETWORK_ERROR") {
    return "Unable to reach the server. Your changes are still here. Save again when the connection is back.";
  }
  if (error.status >= 500) {
    return "The server could not save this diagram. Your changes are still here.";
  }
  return error.message;
}

export function isConflictError(error: ApiError): boolean {
  return error.status === 409 || error.code === "VERSION_CONFLICT";
}

/** A manual retry is offered for transport and server failures only. */
export function isSaveRetryable(error: ApiError): boolean {
  return error.status === 0 || error.status >= 500;
}

export function conflictRefetchFailureMessage(error: ApiError): string {
  if (error.status === 404) {
    return "The latest copy of this diagram is unavailable. Your draft is still here.";
  }
  if (error.status === 0 && error.code === "NETWORK_ERROR") {
    return "Unable to reach the server for the latest copy. Your draft is still here.";
  }
  if (error.status >= 500) {
    return "The latest copy could not be loaded. Your draft is still here.";
  }
  return error.message;
}
