import { describe, expect, test } from "vitest";
import { authLimits, diagramLimits, workspaceLimits } from "@parley/shared";
import {
  validateDiagramName,
  validateMemberEmail,
  validateWorkspaceName,
} from "./validation.ts";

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

describe("diagram name validation", () => {
  test("trims a valid name before submission", () => {
    expect(validateDiagramName("  Checkout topology  ")).toEqual({
      ok: true,
      value: "Checkout topology",
    });
  });

  test("rejects an empty or whitespace-only name", () => {
    expect(validateDiagramName("")).toEqual({
      ok: false,
      error: "Enter a diagram name.",
    });
    expect(validateDiagramName("   ")).toEqual({
      ok: false,
      error: "Enter a diagram name.",
    });
  });

  test("uses the shared diagram name boundaries", () => {
    expect(
      validateDiagramName("x".repeat(diagramLimits.nameMaxLength)),
    ).toEqual({
      ok: true,
      value: "x".repeat(diagramLimits.nameMaxLength),
    });
    expect(
      validateDiagramName("x".repeat(diagramLimits.nameMaxLength + 1)),
    ).toEqual({
      ok: false,
      error: `Diagram name must be at most ${diagramLimits.nameMaxLength} characters.`,
    });
  });
});

describe("member email validation", () => {
  test("trims and lowercases a valid address like the server", () => {
    expect(validateMemberEmail("  Ada@Example.COM  ")).toEqual({
      ok: true,
      value: "ada@example.com",
    });
  });

  test("rejects an empty or whitespace-only address", () => {
    expect(validateMemberEmail("")).toEqual({
      ok: false,
      error: "Enter an email address.",
    });
    expect(validateMemberEmail("   ")).toEqual({
      ok: false,
      error: "Enter an email address.",
    });
  });

  test("rejects addresses that fail the shared pattern", () => {
    for (const email of ["plain", "no@domain", "@example.com", "a b@c.com"]) {
      expect(validateMemberEmail(email)).toEqual({
        ok: false,
        error: "Enter a valid email address.",
      });
    }
  });

  test("uses the shared email maximum length", () => {
    const atMax = `${"a".repeat(authLimits.emailMaxLength - 12)}@example.com`;
    expect(atMax.length).toBe(authLimits.emailMaxLength);
    expect(validateMemberEmail(atMax)).toEqual({
      ok: true,
      value: atMax,
    });
    const tooLong = `${atMax}b`;
    expect(tooLong.length).toBe(authLimits.emailMaxLength + 1);
    expect(validateMemberEmail(tooLong)).toEqual({
      ok: false,
      error: "Enter a valid email address.",
    });
  });
});
