import { describe, expect, test } from "vitest";
import {
  formatWorkspaceUpdatedAt,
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
