import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  getSafeReturnPath,
  Link,
  matchRoute,
  RouterProvider,
} from "./router.tsx";

const routerSource = readFileSync(
  new URL("./router.tsx", import.meta.url),
  "utf8",
);

afterEach(() => {
  vi.unstubAllGlobals();
});

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";
const DIAGRAM_PATH = `/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}`;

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
    expect(matchRoute(DIAGRAM_PATH)).toEqual({
      kind: "diagram",
      path: DIAGRAM_PATH,
      workspaceId: WORKSPACE_ID,
      diagramId: DIAGRAM_ID,
    });
  });

  test("normalizes a trailing slash on the diagram route", () => {
    expect(matchRoute(`${DIAGRAM_PATH}/`)).toEqual({
      kind: "diagram",
      path: DIAGRAM_PATH,
      workspaceId: WORKSPACE_ID,
      diagramId: DIAGRAM_ID,
    });
  });

  test("treats unknown and unsupported nested paths as invalid routes", () => {
    expect(matchRoute("/unknown").kind).toBe("not-found");
    expect(matchRoute(`/workspaces/${WORKSPACE_ID}/diagrams`).kind).toBe(
      "not-found",
    );
    expect(matchRoute("/workspaces/").kind).toBe("workspaces");
    expect(matchRoute(`/workspaces/${WORKSPACE_ID}/diagrams/`).kind).toBe(
      "not-found",
    );
    expect(
      matchRoute(`/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/extra`)
        .kind,
    ).toBe("not-found");
    expect(
      matchRoute(`/workspaces/${WORKSPACE_ID}/other/${DIAGRAM_ID}`).kind,
    ).toBe("not-found");
    expect(matchRoute("/workspaces//diagrams/x").kind).toBe("not-found");
    expect(matchRoute("/workspaces/x/%2Fy").kind).toBe("not-found");
  });
});

describe("link accessibility and native behavior", () => {
  test("forwards aria-current to the native anchor only when provided", () => {
    vi.stubGlobal("window", {
      location: { pathname: "/workspaces", search: "" },
    });
    const markup = renderToStaticMarkup(
      createElement(
        RouterProvider,
        null,
        createElement(Link, {
          to: "/workspaces",
          "aria-current": "page",
          children: "All workspaces",
        }),
        createElement(Link, {
          to: "/workspaces/abc",
          children: "Workspace",
        }),
      ),
    );

    expect(markup).toMatch(
      /<a href="\/workspaces"[^>]*aria-current="page"[^>]*>All workspaces<\/a>/,
    );
    expect(markup).toMatch(/<a href="\/workspaces\/abc"[^>]*>Workspace<\/a>/);
    expect(markup.match(/aria-current="page"/g) ?? []).toHaveLength(1);
  });

  test("keeps native modifier-click and router behavior unchanged", () => {
    expect(routerSource).toContain("event.defaultPrevented");
    expect(routerSource).toContain("event.button !== 0");
    expect(routerSource).toContain("event.metaKey");
    expect(routerSource).toContain("event.ctrlKey");
    expect(routerSource).toContain("event.shiftKey");
    expect(routerSource).toContain("event.altKey");
    expect(routerSource).toContain("aria-current={ariaCurrent}");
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
    expect(
      getSafeReturnPath(`?returnTo=${encodeURIComponent(DIAGRAM_PATH)}`),
    ).toBe(DIAGRAM_PATH);
  });

  test("rejects external, authentication, and unknown return targets", () => {
    expect(getSafeReturnPath("?returnTo=https%3A%2F%2Fexample.com")).toBeNull();
    expect(getSafeReturnPath("?returnTo=%2F%2Fexample.com")).toBeNull();
    expect(getSafeReturnPath("?returnTo=%2Flogin")).toBeNull();
    expect(getSafeReturnPath("?returnTo=%2Funknown")).toBeNull();
    expect(getSafeReturnPath("?returnTo=%2Fworkspaces%2Fa%2Fb")).toBeNull();
    expect(
      getSafeReturnPath(
        `?returnTo=${encodeURIComponent(`/workspaces/${WORKSPACE_ID}/diagrams`)}`,
      ),
    ).toBeNull();
    expect(
      getSafeReturnPath(
        `?returnTo=${encodeURIComponent(`${DIAGRAM_PATH}/extra`)}`,
      ),
    ).toBeNull();
  });
});
