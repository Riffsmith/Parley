import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { WorkspaceSummary } from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { RouterProvider } from "../router.tsx";

const mockState = vi.hoisted(() => ({
  status: "loading" as "loading" | "ready" | "error",
  workspaces: [] as WorkspaceSummary[],
  error: null as ApiError | null,
  loadWorkspaces: vi.fn(async () => {}),
  createWorkspace: vi.fn(async () => ({
    ok: true as const,
    data: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Created workspace",
      ownerId: "11111111-1111-4111-8111-111111111111",
      role: "owner" as const,
      createdAt: "2026-12-18T10:00:00.000Z",
      updatedAt: "2026-12-18T10:00:00.000Z",
    },
  })),
}));

vi.mock("../workspaces/WorkspaceContext.tsx", () => ({
  useWorkspaces: () => mockState,
}));

import { WorkspaceRegister } from "../components/WorkspaceRegister.tsx";
import { WorkspacesPage } from "./WorkspacesPage.tsx";

const OWNED: WorkspaceSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Infrastructure operations",
  ownerId: "11111111-1111-4111-8111-111111111111",
  role: "owner",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
};

const SHARED: WorkspaceSummary = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Network review",
  ownerId: "33333333-3333-4333-8333-333333333333",
  role: "member",
  createdAt: "2026-12-02T10:00:00.000Z",
  updatedAt: "2026-12-17T11:30:00.000Z",
};

const LONG_NAME = "A".repeat(120);

const registerSource = readFileSync(
  new URL("../components/WorkspaceRegister.tsx", import.meta.url),
  "utf8",
);
const pageSource = readFileSync(
  new URL("./WorkspacesPage.tsx", import.meta.url),
  "utf8",
);
const dialogSource = readFileSync(
  new URL("../components/CreateWorkspaceDialog.tsx", import.meta.url),
  "utf8",
);
const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

function renderAt(pathname: string, element: ReactElement): string {
  vi.stubGlobal("window", { location: { pathname, search: "" } });
  return renderToStaticMarkup(createElement(RouterProvider, null, element));
}

beforeEach(() => {
  mockState.status = "loading";
  mockState.workspaces = [];
  mockState.error = null;
  mockState.loadWorkspaces.mockClear();
  mockState.createWorkspace.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("workspace register", () => {
  test("renders one native link per row in server order with access labels and real dates", () => {
    const markup = renderAt(
      "/workspaces",
      createElement(WorkspaceRegister, { workspaces: [OWNED, SHARED] }),
    );

    expect(markup.match(/<li /g) ?? []).toHaveLength(2);
    expect(markup.match(/<a /g) ?? []).toHaveLength(2);
    expect(markup).not.toContain(">Open<");
    expect(markup.indexOf("Infrastructure operations")).toBeLessThan(
      markup.indexOf("Network review"),
    );
    expect(markup).toContain("Owned by you");
    expect(markup).toContain("Shared with you");
    expect(markup).toContain("Access ");
    expect(markup).toContain('dateTime="2026-12-18T10:00:00.000Z"');
    expect(markup).toContain("18 Dec 2026 UTC");
    expect(markup).toContain('dateTime="2026-12-17T11:30:00.000Z"');
    expect(markup).toContain("17 Dec 2026 UTC");
    expect(markup).toContain(
      'href="/workspaces/11111111-1111-4111-8111-111111111111"',
    );
    expect(markup).toContain(
      'href="/workspaces/22222222-2222-4222-8222-222222222222"',
    );
    expect(markup).toContain("min-h-11");
    expect(markup).toContain("py-4");
    // The shared page container owns the single outer border; rows do not
    // add a nested border or card.
    expect(markup).not.toContain("border border-border-subtle");
    expect(markup).toContain("sm:grid-cols-[minmax(0,1fr)_9rem_11rem]");
    expect(markup).toContain("text-body text-text-secondary");
    expect(markup).toContain("focus-visible:outline-2");
    expect(markup).toContain("px-5 py-4");
    expect(registerSource).not.toContain("border-y");
    expect(registerSource).not.toContain("rounded-panel");
    expect(registerSource).not.toContain("shadow-");
  });

  test("keeps long unbroken names complete and wraps them", () => {
    const markup = renderAt(
      "/workspaces",
      createElement(WorkspaceRegister, {
        workspaces: [{ ...OWNED, name: LONG_NAME }],
      }),
    );

    expect(markup).toContain(LONG_NAME);
    expect(markup).toContain("break-words");
    expect(markup).toContain("min-w-0");
    expect(registerSource).not.toContain("truncate");
    expect(registerSource).not.toContain("line-clamp");
  });
});

describe("all workspaces index states", () => {
  test("renders loading with one announced status and no fake records", () => {
    mockState.status = "loading";
    mockState.workspaces = [OWNED];
    const markup = renderAt("/workspaces", createElement(WorkspacesPage));

    expect(markup.match(/role="status"/g) ?? []).toHaveLength(1);
    expect(markup).toContain("Loading workspaces…");
    expect(markup).toContain('aria-busy="true"');
    expect(markup).not.toContain("<li ");
    expect(markup).not.toContain("Infrastructure operations");
    expect(markup.match(/>New workspace</g) ?? []).toHaveLength(1);
    expect(markup).toContain("Create workspace");
    expect(markup).toContain("Workspace name");
    expect(markup).toContain(
      "mt-6 rounded-control border border-border-subtle bg-surface-panel",
    );
    expect(pageSource).not.toContain("border-y");
  });

  test("renders the error state with Retry in the same register layout", () => {
    mockState.status = "error";
    mockState.workspaces = [OWNED];
    mockState.error = {
      status: 500,
      code: "INTERNAL_ERROR",
      message: "Could not load workspaces.",
    };
    const markup = renderAt("/workspaces", createElement(WorkspacesPage));

    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Could not load workspaces.");
    expect(markup).toContain(">Retry<");
    expect(markup).not.toContain("<li ");
    expect(markup).not.toContain("Infrastructure operations");
    expect(markup.match(/>New workspace</g) ?? []).toHaveLength(1);
  });

  test("renders the empty state with one New workspace action and no fake rows", () => {
    mockState.status = "ready";
    const markup = renderAt("/workspaces", createElement(WorkspacesPage));

    expect(markup).toContain("No workspaces yet");
    expect(markup).not.toContain("<li ");
    expect(markup.match(/>New workspace</g) ?? []).toHaveLength(1);
    expect(markup).toContain('aria-hidden="true"');
  });

  test("renders the ready register with one New workspace action", () => {
    mockState.status = "ready";
    mockState.workspaces = [OWNED, SHARED];
    const markup = renderAt("/workspaces", createElement(WorkspacesPage));

    expect(markup.match(/<li /g) ?? []).toHaveLength(2);
    expect(markup.match(/<a /g) ?? []).toHaveLength(2);
    expect(markup.match(/>New workspace</g) ?? []).toHaveLength(1);
    expect(markup).toContain("All workspaces");
    expect(markup).toContain("Infrastructure operations");
    expect(markup).toContain("Network review");
    expect(
      markup.match(/rounded-control border border-border-subtle/g) ?? [],
    ).toHaveLength(1);
  });
});

describe("workspace creation and account isolation", () => {
  test("reuses the existing create dialog focus, guard, pending and draft behavior", () => {
    expect(dialogSource).toContain("dialog.showModal()");
    expect(dialogSource).toContain(
      "window.requestAnimationFrame(() => inputRef.current?.focus())",
    );
    expect(dialogSource).toContain("if (pendingRef.current) {");
    expect(dialogSource).toContain("disabled={submitting}");
    expect(dialogSource).toContain("<Spinner />");
    expect(dialogSource).toContain("onCreated(result.data)");
    expect(dialogSource).toContain('closeReasonRef.current = "success"');

    const failureBranch = dialogSource.slice(
      dialogSource.indexOf("if (!result.ok)"),
      dialogSource.indexOf('closeReasonRef.current = "success"'),
    );
    expect(failureBranch).not.toContain("setName(");
    expect(failureBranch).toContain("setFormError(");

    expect(pageSource.match(/<CreateWorkspaceDialog/g) ?? []).toHaveLength(1);
    expect(pageSource).toContain(
      "onCreated={(workspace) => navigate(`/workspaces/${workspace.id}`)}",
    );
    expect(dialogSource).toContain("dialogFocusTarget(");
    expect(dialogSource).toContain("fallbackFocusRef?.current ?? null");
    expect(pageSource).toContain("fallbackFocusRef={headingRef}");
    expect(pageSource).toContain("tabIndex={-1}");
  });

  test("keeps stale account data out of loading and error states", () => {
    expect(appSource).toContain("key={auth.user.id}");
    expect(appSource).toContain("onSessionExpired={auth.expireSession}");
    expect(pageSource).toContain('status === "ready" && workspaces.length > 0');
    expect(pageSource).toContain(
      'status === "ready" && workspaces.length === 0',
    );
  });
});
