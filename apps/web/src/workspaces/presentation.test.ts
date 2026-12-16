import { describe, expect, test } from "vitest";
import type { ApiError } from "../api/client.ts";
import {
  canAddMembers,
  diagramErrorMessage,
  diagramListErrorMessage,
  formatWorkspaceUpdatedAt,
  isRetryableError,
  memberListErrorMessage,
  memberRoleLabel,
  workspaceErrorMessage,
  workspaceRoleLabel,
} from "./presentation.ts";

describe("workspace presentation", () => {
  test("uses the approved access labels", () => {
    expect(workspaceRoleLabel("owner")).toBe("Owned by you");
    expect(workspaceRoleLabel("member")).toBe("Shared with you");
  });

  test("formats the real updated timestamp in UTC", () => {
    expect(formatWorkspaceUpdatedAt("2026-12-16T14:30:00.000Z")).toBe(
      "16 Dec 2026 UTC",
    );
  });

  test("does not invent a date for an invalid timestamp", () => {
    expect(formatWorkspaceUpdatedAt("not-a-date")).toBe("Date unavailable");
  });

  test("uses safe resource failure messages", () => {
    expect(
      workspaceErrorMessage({
        status: 404,
        code: "NOT_FOUND",
        message: "Workspace not found.",
      }),
    ).toBe("Workspace not found or you do not have access.");
    expect(
      workspaceErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
      }),
    ).toBe("This workspace link is invalid.");
  });
});

describe("member presentation", () => {
  test("uses plain role labels", () => {
    expect(memberRoleLabel("owner")).toBe("Owner");
    expect(memberRoleLabel("member")).toBe("Member");
  });

  test("grants the add-member action to the owner only", () => {
    expect(canAddMembers("owner")).toBe(true);
    expect(canAddMembers("member")).toBe(false);
  });

  test("reuses the single-line UTC date format for join dates", () => {
    expect(formatWorkspaceUpdatedAt("2026-12-16T14:30:00.000Z")).toBe(
      "16 Dec 2026 UTC",
    );
  });
});

describe("retry and section error presentation", () => {
  test("treats transport failures and server errors as retryable", () => {
    const network: ApiError = {
      status: 0,
      code: "NETWORK_ERROR",
      message: "Unable to reach the server.",
    };
    const server: ApiError = {
      status: 500,
      code: "INTERNAL_ERROR",
      message: "",
    };
    const badRequest: ApiError = {
      status: 400,
      code: "VALIDATION_ERROR",
      message: "",
    };
    const notFound: ApiError = { status: 404, code: "NOT_FOUND", message: "" };

    expect(isRetryableError(network)).toBe(true);
    expect(isRetryableError(server)).toBe(true);
    expect(isRetryableError(badRequest)).toBe(false);
    expect(isRetryableError(notFound)).toBe(false);
  });

  test("maps diagram failure codes to non-disclosing messages", () => {
    expect(
      diagramErrorMessage({
        status: 404,
        code: "NOT_FOUND",
        message: "Diagram not found.",
      }),
    ).toBe("Diagram not found or you do not have access.");
    expect(
      diagramErrorMessage({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
      }),
    ).toBe("This diagram link is invalid.");
  });

  test("keeps section list failures non-disclosing", () => {
    const notFound: ApiError = {
      status: 404,
      code: "NOT_FOUND",
      message: "Workspace not found.",
    };
    expect(diagramListErrorMessage(notFound)).toBe(
      "Workspace not found or you do not have access.",
    );
    expect(memberListErrorMessage(notFound)).toBe(
      "Workspace not found or you do not have access.",
    );
    const network: ApiError = {
      status: 0,
      code: "NETWORK_ERROR",
      message: "Unable to reach the server.",
    };
    expect(diagramListErrorMessage(network)).toBe(network.message);
    expect(memberListErrorMessage(network)).toBe(network.message);
  });
});
