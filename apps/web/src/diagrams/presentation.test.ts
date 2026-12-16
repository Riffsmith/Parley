import { describe, expect, test } from "vitest";
import type { ApiError } from "../api/client.ts";
import {
  conflictRefetchFailureMessage,
  isConflictError,
  isSaveRetryable,
  saveFailureMessage,
} from "./presentation.ts";

function apiError(
  status: number,
  code: string,
  message = "Server message.",
): ApiError {
  return { status, code, message };
}

describe("diagram save presentation", () => {
  test("identifies conflicts without treating them as ordinary validation or retry", () => {
    const conflict = apiError(
      409,
      "VERSION_CONFLICT",
      "This diagram changed since you loaded it.",
    );

    expect(isConflictError(conflict)).toBe(true);
    expect(isSaveRetryable(conflict)).toBe(false);
    expect(saveFailureMessage(conflict)).toBe(
      "This diagram changed elsewhere. Your changes were not saved.",
    );
  });

  test("keeps unsaved work in validation, payload and access messages", () => {
    expect(saveFailureMessage(apiError(400, "VALIDATION_ERROR"))).toContain(
      "Your changes are still here.",
    );
    expect(saveFailureMessage(apiError(413, "PAYLOAD_TOO_LARGE"))).toContain(
      "too large",
    );
    expect(saveFailureMessage(apiError(404, "NOT_FOUND"))).toBe(
      "Diagram not found or you no longer have access. Your changes are still here. Return to your workspaces to continue.",
    );
  });

  test("offers a manual retry only for transport and server failures", () => {
    const network = apiError(0, "NETWORK_ERROR");
    const server = apiError(500, "INTERNAL_ERROR");

    expect(isSaveRetryable(network)).toBe(true);
    expect(isSaveRetryable(server)).toBe(true);
    expect(isSaveRetryable(apiError(400, "VALIDATION_ERROR"))).toBe(false);
    expect(isSaveRetryable(apiError(404, "NOT_FOUND"))).toBe(false);
    expect(saveFailureMessage(network)).toContain("Save again");
    expect(saveFailureMessage(server)).toContain(
      "Your changes are still here.",
    );
  });

  test("explains a failed conflict refetch without exposing details", () => {
    expect(conflictRefetchFailureMessage(apiError(404, "NOT_FOUND"))).toBe(
      "The latest copy of this diagram is unavailable. Your draft is still here.",
    );
    expect(conflictRefetchFailureMessage(apiError(500, "INTERNAL_ERROR"))).toBe(
      "The latest copy could not be loaded. Your draft is still here.",
    );
  });
});
