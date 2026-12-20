import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import type {
  DiagramSummary,
  WorkspaceMember,
  WorkspaceSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { RouterProvider } from "../router.tsx";

const mockState = vi.hoisted(() => ({
  getWorkspace: vi.fn(async () => ({ ok: true as const, data: null })),
  listDiagrams: vi.fn(async () => ({ ok: true as const, data: [] })),
  listMembers: vi.fn(async () => ({ ok: true as const, data: [] })),
  createDiagram: vi.fn(async () => ({
    ok: true as const,
    data: null,
  })),
  addMember: vi.fn(async () => ({ ok: true as const, data: null })),
}));

vi.mock("../workspaces/WorkspaceContext.tsx", () => ({
  useWorkspaces: () => mockState,
}));

import {
  DiagramRegister,
  DiagramsSection,
} from "../components/DiagramsSection.tsx";
import {
  MembersDisclosure,
  type MembersState,
} from "../components/MembersSection.tsx";
import {
  WorkspaceDetailPage,
  WorkspaceHeader,
} from "./WorkspaceDetailPage.tsx";
import { dialogFocusTarget } from "../components/dialogFocus.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LONG_NAME = "A".repeat(120);
const LONG_EMAIL = `${"b".repeat(80)}@example.com`;

const WORKSPACE: WorkspaceSummary = {
  id: WORKSPACE_ID,
  name: "Infrastructure operations",
  ownerId: OWNER_ID,
  role: "owner",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
};

const FIRST_DIAGRAM: DiagramSummary = {
  id: "22222222-2222-4222-8222-222222222222",
  workspaceId: WORKSPACE_ID,
  name: "Checkout topology",
  createdBy: OWNER_ID,
  version: 3,
  createdAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
};

const SECOND_DIAGRAM: DiagramSummary = {
  id: "33333333-3333-4333-8333-333333333333",
  workspaceId: WORKSPACE_ID,
  name: LONG_NAME,
  createdBy: MEMBER_ID,
  version: 1,
  createdAt: "2026-12-11T10:00:00.000Z",
  updatedAt: "2026-12-17T11:30:00.000Z",
};

const DIAGRAMS: DiagramSummary[] = [FIRST_DIAGRAM, SECOND_DIAGRAM];

const OWNER_MEMBER: WorkspaceMember = {
  userId: OWNER_ID,
  email: "owner@example.com",
  displayName: "Owner Person",
  role: "owner",
  joinedAt: "2026-12-01T10:00:00.000Z",
};

const PLAIN_MEMBER: WorkspaceMember = {
  userId: MEMBER_ID,
  email: "member@example.com",
  displayName: "Member Person",
  role: "member",
  joinedAt: "2026-12-02T10:00:00.000Z",
};

const MEMBERS: WorkspaceMember[] = [OWNER_MEMBER, PLAIN_MEMBER];

const detailSource = readFileSync(
  new URL("./WorkspaceDetailPage.tsx", import.meta.url),
  "utf8",
);
const diagramsSource = readFileSync(
  new URL("../components/DiagramsSection.tsx", import.meta.url),
  "utf8",
);
const membersSource = readFileSync(
  new URL("../components/MembersSection.tsx", import.meta.url),
  "utf8",
);
const createDiagramSource = readFileSync(
  new URL("../components/CreateDiagramDialog.tsx", import.meta.url),
  "utf8",
);
const addMemberSource = readFileSync(
  new URL("../components/AddMemberDialog.tsx", import.meta.url),
  "utf8",
);
const createWorkspaceSource = readFileSync(
  new URL("../components/CreateWorkspaceDialog.tsx", import.meta.url),
  "utf8",
);
const confirmDialogSource = readFileSync(
  new URL("../components/ConfirmDialog.tsx", import.meta.url),
  "utf8",
);
const editorPageSource = readFileSync(
  new URL("./DiagramEditorPage.tsx", import.meta.url),
  "utf8",
);
const workspacesPageSource = readFileSync(
  new URL("./WorkspacesPage.tsx", import.meta.url),
  "utf8",
);

function renderAt(pathname: string, element: ReactElement): string {
  vi.stubGlobal("window", { location: { pathname, search: "" } });
  return renderToStaticMarkup(createElement(RouterProvider, null, element));
}

function renderMembers(role: "owner" | "member", state: MembersState): string {
  return renderAt(
    `/workspaces/${WORKSPACE_ID}`,
    createElement(MembersDisclosure, {
      workspaceId: WORKSPACE_ID,
      workspaceName: WORKSPACE.name,
      role,
      state,
      currentUserId: OWNER_ID,
      onAdded: () => {},
      onRemoved: () => {},
      onRemove: async () => ({ ok: true as const, data: undefined }),
      onRetry: () => {},
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("workspace detail hierarchy", () => {
  test("renders a compact header with a path back, full name, role and real updated date", () => {
    const markup = renderAt(
      `/workspaces/${WORKSPACE_ID}`,
      createElement(WorkspaceHeader, { workspace: WORKSPACE }),
    );

    expect(detailSource).toContain('to="/workspaces"');
    expect(detailSource).toContain("Back to All workspaces");
    expect(markup).toContain("Infrastructure operations");
    expect(markup).toContain("Owned by you");
    expect(markup).toContain('dateTime="2026-12-18T10:00:00.000Z"');
    expect(markup).toContain("18 Dec 2026 UTC");
    expect(markup).toContain("Updated ");
    expect(markup).toContain('id="workspace-heading"');
    expect(markup).not.toContain("<dl");
    expect(markup).not.toContain(">Access</dt>");
  });

  test("keeps the loading state safe and the ready header focusable", () => {
    const markup = renderAt(
      `/workspaces/${WORKSPACE_ID}`,
      createElement(WorkspaceDetailPage, { workspaceId: WORKSPACE_ID }),
    );

    expect(markup).toContain('href="/workspaces"');
    expect(markup).toContain('role="status"');
    expect(markup).toContain("Loading workspace…");
    expect(markup).toContain('id="workspace-heading"');
    expect(markup).not.toContain("Members");
    expect(markup).not.toContain("Diagrams");
    expect(detailSource).toContain("headingRef.current?.focus()");
    expect(detailSource).toContain('aria-labelledby="workspace-heading"');
  });

  test("keeps a matching heading id for delegated labels in loading and error states", () => {
    const loadingMarkup = renderAt(
      `/workspaces/${WORKSPACE_ID}`,
      createElement(WorkspaceDetailPage, { workspaceId: WORKSPACE_ID }),
    );

    expect(loadingMarkup).toMatch(
      /<h1 id="workspace-heading"[^>]*>Workspace<\/h1>/,
    );
    expect(loadingMarkup).toContain('aria-labelledby="workspace-heading"');
    expect(detailSource).toMatch(
      /<h1[^>]*id="workspace-heading"[^>]*>\s*Workspace unavailable/,
    );
  });

  test("renders Members before Diagrams and keeps each section independent", () => {
    expect(detailSource.indexOf("<MembersSection")).toBeGreaterThan(-1);
    expect(detailSource.indexOf("<DiagramsSection")).toBeGreaterThan(-1);
    expect(detailSource.indexOf("<MembersSection")).toBeLessThan(
      detailSource.indexOf("<DiagramsSection"),
    );

    expect(diagramsSource).toContain(
      "const [state, setState] = useState<DiagramsState>",
    );
    expect(diagramsSource).toContain(
      "const [reloadGeneration, setReloadGeneration] = useState(0)",
    );
    expect(diagramsSource).toContain("if (result.error.status === 401)");
    expect(diagramsSource).toContain("diagramListErrorMessage(state.error)");
    expect(diagramsSource).toContain(
      'state.status === "ready" && state.diagrams.length === 0',
    );

    expect(membersSource).toContain(
      "const [state, setState] = useState<MembersState>",
    );
    expect(membersSource).toContain(
      "const [reloadGeneration, setReloadGeneration] = useState(0)",
    );
    expect(membersSource).toContain("if (result.error.status === 401)");
    expect(membersSource).toContain("memberListErrorMessage(state.error)");
    expect(membersSource).toContain(
      "listMembers(workspaceId, controller.signal)",
    );
  });
});

describe("diagram register", () => {
  test("renders one native link per row in server order with updated metadata", () => {
    const markup = renderAt(
      `/workspaces/${WORKSPACE_ID}`,
      createElement(DiagramRegister, {
        workspaceId: WORKSPACE_ID,
        diagrams: DIAGRAMS,
      }),
    );

    expect(markup.match(/<li /g) ?? []).toHaveLength(2);
    expect(markup.match(/<a /g) ?? []).toHaveLength(2);
    expect(markup).not.toContain(">Open<");
    expect(markup).not.toContain("Open Checkout topology");
    expect(markup).not.toContain("Action");
    expect(markup.indexOf("Checkout topology")).toBeLessThan(
      markup.indexOf(LONG_NAME),
    );
    expect(markup).toContain(
      `href="/workspaces/${WORKSPACE_ID}/diagrams/${FIRST_DIAGRAM.id}"`,
    );
    expect(markup).toContain(
      `href="/workspaces/${WORKSPACE_ID}/diagrams/${SECOND_DIAGRAM.id}"`,
    );
    expect(markup).toContain('dateTime="2026-12-18T10:00:00.000Z"');
    expect(markup).toContain("18 Dec 2026 UTC");
    expect(markup).toContain('dateTime="2026-12-17T11:30:00.000Z"');
    expect(markup).toContain("17 Dec 2026 UTC");
    expect(markup).toContain("Updated ");
    expect(markup).toContain("rounded-control border border-border-subtle");
    expect(markup).toContain("min-h-11");
    expect(markup).toContain("px-5 py-4");
    expect(markup).toContain("break-words");
    expect(markup).toContain("min-w-0");
    expect(markup).toContain("grid-cols-1");
    expect(markup).toContain("sm:grid-cols-[minmax(0,1fr)_11rem]");
    expect(markup).toContain("focus-visible:outline-2");
    expect(diagramsSource.match(/<Link/g) ?? []).toHaveLength(1);
    expect(diagramsSource).toContain("{diagrams.map((diagram) => {");
    expect(diagramsSource).toContain("diagramPath");
    expect(diagramsSource).not.toContain("truncate");
    expect(diagramsSource).not.toContain("line-clamp");
  });

  test("renders one loading status and keeps the create action out until ready", () => {
    const markup = renderAt(
      `/workspaces/${WORKSPACE_ID}`,
      createElement(DiagramsSection, { workspaceId: WORKSPACE_ID }),
    );

    expect(markup.match(/role="status"/g) ?? []).toHaveLength(1);
    expect(markup).toContain("Loading diagrams…");
    expect(markup).toContain('aria-busy="true"');
    expect(markup).not.toContain("<a ");
    expect(markup).not.toContain("New diagram");
    expect(markup).not.toContain("No diagrams yet");
  });

  test("wires one New diagram action beside the heading when the list is ready", () => {
    expect(diagramsSource).toMatch(
      /state\.status === "ready" \? \([\s\S]*?<CreateDiagramDialog[\s\S]*?onCreated=\{\(diagram\) => openDiagram\(diagram\)\}/,
    );
    expect(diagramsSource).toContain(
      "navigate(`/workspaces/${workspaceId}/diagrams/${diagram.id}`)",
    );
    expect(diagramsSource).toMatch(
      /state\.status === "ready" && state\.diagrams\.length === 0/,
    );
    expect(diagramsSource).toContain("No diagrams yet");
    expect(diagramsSource).toContain("CreateDiagramDialog");
    expect(diagramsSource.match(/<CreateDiagramDialog/g) ?? []).toHaveLength(1);

    expect(createDiagramSource).toContain("dialog.showModal()");
    expect(createDiagramSource).toContain(
      "window.requestAnimationFrame(() => inputRef.current?.focus())",
    );
    expect(createDiagramSource).toContain("if (pendingRef.current) {");
    expect(createDiagramSource).toContain("disabled={submitting}");
    expect(createDiagramSource).toContain("onCreated(result.data)");
    expect(createDiagramSource).toContain('closeReasonRef.current = "success"');
    const failureBranch = createDiagramSource.slice(
      createDiagramSource.indexOf("if (!result.ok)"),
      createDiagramSource.indexOf('closeReasonRef.current = "success"'),
    );
    expect(failureBranch).not.toContain("setName(");
    expect(failureBranch).toContain("setFormError(");
  });
});

describe("members disclosure", () => {
  test("renders a collapsed native disclosure with a plain summary and mounted content", () => {
    const markup = renderMembers("owner", {
      status: "ready",
      members: MEMBERS,
    });

    expect(markup).toContain("<details");
    expect(markup).not.toMatch(/<details[^>]*\bopen\b/);
    const summaryStart = markup.indexOf("<summary");
    const summaryEnd = markup.indexOf("</summary>");
    expect(summaryStart).toBeGreaterThan(-1);
    expect(summaryEnd).toBeGreaterThan(summaryStart);
    const summary = markup.slice(summaryStart, summaryEnd);
    expect(summary).toContain("Members");
    expect(summary).not.toContain("<button");
    expect(summary).not.toContain("<a ");
    expect(markup).toContain("Owner Person");
    expect(markup).toContain("Member Person");
    expect(markup).toContain("focus-visible:outline-2");
    expect(membersSource).toContain('<details className="group">');
    expect(membersSource).toContain(
      "listMembers(workspaceId, controller.signal)",
    );
    expect(membersSource).toContain("setState((current) =>");
    expect(membersSource).toContain("...current.members.filter(");
  });

  test("shows Add member only for the owner once the list is ready", () => {
    const ownerMarkup = renderMembers("owner", {
      status: "ready",
      members: MEMBERS,
    });
    const memberMarkup = renderMembers("member", {
      status: "ready",
      members: MEMBERS,
    });
    const loadingOwnerMarkup = renderMembers("owner", {
      status: "loading",
    });

    expect(ownerMarkup).toContain("Add member");
    expect(memberMarkup).not.toContain("Add member");
    expect(loadingOwnerMarkup).not.toContain("Add member");
    expect(memberMarkup).toContain("Owner Person");
    expect(memberMarkup).toContain("Member Person");
    expect(memberMarkup).toContain("Owner");
    expect(memberMarkup).toContain("Member");
    expect(memberMarkup).toContain('dateTime="2026-12-01T10:00:00.000Z"');
    expect(memberMarkup).toContain("01 Dec 2026 UTC");
    expect(membersSource).toContain(
      'state.status === "ready" && canAddMembers(role)',
    );
    expect(membersSource).toContain("<AddMemberDialog");
    expect(membersSource).toContain("fallbackFocusRef={fallbackFocusRef}");
  });

  test("keeps long member names and emails wrapping", () => {
    const markup = renderMembers("member", {
      status: "ready",
      members: [
        {
          ...PLAIN_MEMBER,
          displayName: LONG_NAME,
          email: LONG_EMAIL,
        },
      ],
    });

    expect(markup).toContain(LONG_NAME);
    expect(markup).toContain(LONG_EMAIL);
    expect(markup).toContain("break-words");
    expect(markup).toContain("min-w-0");
    expect(markup).toContain("grid-cols-1");
    expect(membersSource).not.toContain("truncate");
    expect(membersSource).not.toContain("line-clamp");
  });

  test("preserves error retry behavior and the add-member dialog workflow", () => {
    const retryable = renderMembers("member", {
      status: "error",
      error: {
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Could not load members.",
      } satisfies ApiError,
    });
    const denied = renderMembers("member", {
      status: "error",
      error: {
        status: 404,
        code: "NOT_FOUND",
        message: "Workspace not found or you do not have access.",
      } satisfies ApiError,
    });

    expect(retryable).toContain('role="alert"');
    expect(retryable).toContain("Could not load members.");
    expect(retryable).toContain(">Retry<");
    expect(denied).toContain("Workspace not found or you do not have access.");
    expect(denied).not.toContain(">Retry<");

    expect(addMemberSource).toContain("dialog.showModal()");
    expect(addMemberSource).toContain(
      "window.requestAnimationFrame(() => inputRef.current?.focus())",
    );
    expect(addMemberSource).toContain("if (pendingRef.current) {");
    expect(addMemberSource).toContain("disabled={submitting}");
    expect(addMemberSource).toContain("onAdded(result.data)");
    expect(addMemberSource).toContain('closeReasonRef.current = "success"');
    const failureBranch = addMemberSource.slice(
      addMemberSource.indexOf("if (!result.ok)"),
      addMemberSource.indexOf('closeReasonRef.current = "success"'),
    );
    expect(failureBranch).not.toContain("setEmail(");
    expect(failureBranch).toContain("setFormError(");
  });
});

describe("dialog focus fallback", () => {
  test("prefers the connected opener and falls back to a connected visible target", () => {
    const openerFocus = vi.fn();
    const fallbackFocus = vi.fn();
    const opener = { isConnected: true, focus: openerFocus };
    const fallback = { isConnected: true, focus: fallbackFocus };

    expect(dialogFocusTarget(opener, fallback)).toBe(opener);
    dialogFocusTarget(opener, fallback)?.focus();
    expect(openerFocus).toHaveBeenCalledTimes(1);
    expect(fallbackFocus).not.toHaveBeenCalled();

    const removedOpener = { isConnected: false, focus: openerFocus };
    expect(dialogFocusTarget(removedOpener, fallback)).toBe(fallback);
    dialogFocusTarget(removedOpener, fallback)?.focus();
    expect(fallbackFocus).toHaveBeenCalledTimes(1);

    expect(dialogFocusTarget(null, null)).toBeNull();
    expect(
      dialogFocusTarget(removedOpener, {
        isConnected: false,
        focus: fallbackFocus,
      }),
    ).toBeNull();
  });

  test("wires fallback focus through every dialog and its browsing page", () => {
    for (const source of [
      createWorkspaceSource,
      createDiagramSource,
      addMemberSource,
      confirmDialogSource,
    ]) {
      expect(source).toContain("dialogFocusTarget(");
      expect(source).toContain("fallbackFocusRef?.current ?? null");
      expect(source).toContain("fallbackFocusRef?:");
    }
    expect(workspacesPageSource).toContain("fallbackFocusRef={headingRef}");
    expect(workspacesPageSource).toContain("tabIndex={-1}");
    expect(
      detailSource.match(/fallbackFocusRef={headingRef}/g) ?? [],
    ).toHaveLength(4);
    expect(membersSource).toContain("fallbackFocusRef={fallbackFocusRef}");
    expect(diagramsSource).toContain("fallbackFocusRef={fallbackFocusRef}");
    expect(editorPageSource).toContain("fallbackFocusRef={headingRef}");
  });
});
