import { describe, expect, test } from "vitest";
import { getSafeReturnPath, matchRoute } from "./router.tsx";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

describe("route matching", () => {
  test("matches the application routes", () => {
    expect(matchRoute("/")).toEqual({ kind: "root", path: "/" });
    expect(matchRoute("/login")).toEqual({ kind: "login", path: "/login" });
    expect(matchRoute("/register")).toEqual({
      kind: "register",
      path: "/register",
    });
    expect(matchRoute("/workspaces")).toEqual({
      kind: "workspaces",
      path: "/workspaces",
    });
    expect(matchRoute(`/workspaces/${WORKSPACE_ID}`)).toEqual({
      kind: "workspace",
      path: `/workspaces/${WORKSPACE_ID}`,
      workspaceId: WORKSPACE_ID,
    });
  });

  test("treats unknown and unsupported nested paths as invalid routes", () => {
    expect(matchRoute("/unknown").kind).toBe("not-found");
    expect(matchRoute(`/workspaces/${WORKSPACE_ID}/diagrams`).kind).toBe(
      "not-found",
    );
    expect(matchRoute("/workspaces/").kind).toBe("workspaces");
  });
});

describe("safe return paths", () => {
  test("accepts known internal protected workspace paths", () => {
    expect(getSafeReturnPath("?returnTo=%2Fworkspaces")).toBe("/workspaces");
    expect(
      getSafeReturnPath(
        `?returnTo=${encodeURIComponent(`/workspaces/${WORKSPACE_ID}`)}`,
      ),
    ).toBe(`/workspaces/${WORKSPACE_ID}`);
  });

  test("rejects external, authentication, and unknown return targets", () => {
    expect(getSafeReturnPath("?returnTo=https%3A%2F%2Fexample.com")).toBeNull();
    expect(getSafeReturnPath("?returnTo=%2F%2Fexample.com")).toBeNull();
    expect(getSafeReturnPath("?returnTo=%2Flogin")).toBeNull();
    expect(getSafeReturnPath("?returnTo=%2Funknown")).toBeNull();
    expect(getSafeReturnPath("?returnTo=%2Fworkspaces%2Fa%2Fb")).toBeNull();
  });
});
