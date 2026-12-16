import { describe, expect, test } from "vitest";
import { workspaceLimits } from "@parley/shared";
import { validateWorkspaceName } from "./validation.ts";

describe("workspace name validation", () => {
  test("trims a valid name before submission", () => {
    expect(validateWorkspaceName("  Network review  ")).toEqual({
      ok: true,
      value: "Network review",
    });
  });

  test("rejects an empty or whitespace-only name", () => {
    expect(validateWorkspaceName("")).toEqual({
      ok: false,
      error: "Enter a workspace name.",
    });
    expect(validateWorkspaceName("   ")).toEqual({
      ok: false,
      error: "Enter a workspace name.",
    });
  });

  test("uses the shared workspace name boundaries", () => {
    expect(
      validateWorkspaceName("x".repeat(workspaceLimits.nameMaxLength)),
    ).toEqual({
      ok: true,
      value: "x".repeat(workspaceLimits.nameMaxLength),
    });
    expect(
      validateWorkspaceName("x".repeat(workspaceLimits.nameMaxLength + 1)),
    ).toEqual({
      ok: false,
      error: `Workspace name must be at most ${workspaceLimits.nameMaxLength} characters.`,
    });
  });
});
