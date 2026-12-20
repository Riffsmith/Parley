import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { DiagramDocument, WorkspaceMember } from "@parley/shared";
import type { ApiResult } from "../api/client.ts";
import type {
  RealtimeTransport,
  RealtimeTransportFactory,
  RealtimeTransportHandlers,
} from "../realtime/index.ts";
import { parseServerFrame } from "../realtime/messages.ts";
import { isTransientRealtimeFailure } from "../realtime/reconnect.ts";
import { LiveDiagramEditor } from "../diagrams/liveEditor.ts";
import { describeLiveStatus } from "../diagrams/livePresentation.ts";
import { removeMember } from "../api/members.ts";
import { canRemoveWorkspaceMember } from "../workspaces/presentation.ts";
import { RouterProvider } from "../router.tsx";
import { RemoveMemberDialog } from "./RemoveMemberDialog.tsx";
import { MembersDisclosure, type MembersState } from "./MembersSection.tsx";

const mockWorkspaceContext = vi.hoisted(() => ({
  addMember: vi.fn(async () => ({ ok: true as const, data: null })),
  removeMember: vi.fn(async () => ({ ok: true as const, data: undefined })),
}));

vi.mock("../workspaces/WorkspaceContext.tsx", () => ({
  useWorkspaces: () => mockWorkspaceContext,
}));

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";
const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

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

const dialogSource = readFileSync(
  new URL("./RemoveMemberDialog.tsx", import.meta.url),
  "utf8",
);
const membersSource = readFileSync(
  new URL("./MembersSection.tsx", import.meta.url),
  "utf8",
);
const detailSource = readFileSync(
  new URL("../pages/WorkspaceDetailPage.tsx", import.meta.url),
  "utf8",
);
const editorSource = readFileSync(
  new URL("../pages/DiagramEditorPage.tsx", import.meta.url),
  "utf8",
);
const contextSource = readFileSync(
  new URL("../workspaces/WorkspaceContext.tsx", import.meta.url),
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
      workspaceName: "Core Network",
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

describe("member removal policy and API client", () => {
  test("allows only the owner to remove a regular member", () => {
    expect(canRemoveWorkspaceMember("owner", "member")).toBe(true);
    expect(canRemoveWorkspaceMember("owner", "owner")).toBe(false);
    expect(canRemoveWorkspaceMember("member", "member")).toBe(false);
    expect(canRemoveWorkspaceMember("member", "owner")).toBe(false);
  });

  test("sends DELETE to the nested member route and requires a 204 response", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await removeMember(WORKSPACE_ID, MEMBER_ID);
    expect(result).toEqual({ ok: true, data: undefined });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/members/${MEMBER_ID}`,
      expect.objectContaining({
        method: "DELETE",
        credentials: "same-origin",
      }),
    );
    expect(capturedInit?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({});

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200 })),
    );
    const wrongStatus = await removeMember(WORKSPACE_ID, MEMBER_ID);
    expect(wrongStatus.ok).toBe(false);
    if (!wrongStatus.ok) {
      expect(wrongStatus.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("maps forbidden, member-not-found, workspace-not-found and session errors unchanged", async () => {
    const cases = [
      {
        status: 403,
        code: "FORBIDDEN",
        message: "The workspace owner cannot be removed.",
      },
      {
        status: 404,
        code: "NOT_FOUND",
        message: "Member not found.",
      },
      {
        status: 404,
        code: "NOT_FOUND",
        message: "Workspace not found.",
      },
      {
        status: 401,
        code: "UNAUTHENTICATED",
        message: "Sign in to continue.",
      },
    ];
    for (const item of cases) {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(JSON.stringify({ error: item }), {
              status: item.status,
              headers: { "content-type": "application/json" },
            }),
        ),
      );
      const result = await removeMember(WORKSPACE_ID, MEMBER_ID);
      expect(result).toEqual({
        ok: false,
        error: {
          status: item.status,
          code: item.code,
          message: item.message,
        },
      });
    }
  });
});

describe("remove member dialog and owner-only action", () => {
  test("confirms the member and workspace and explains that access ends while contributions stay", () => {
    const markup = renderToStaticMarkup(
      createElement(RemoveMemberDialog, {
        workspaceName: "Core Network",
        memberName: "Member Person",
        memberEmail: "member@example.com",
        onRemove: async (): Promise<ApiResult<void>> => ({
          ok: true,
          data: undefined,
        }),
        onRemoved: () => {},
      }),
    );
    expect(markup).toContain(
      'aria-label="Remove Member Person from Core Network"',
    );
    expect(markup).toContain("Remove member</h2>");
    expect(markup).toContain("Member Person");
    expect(markup).toContain("member@example.com");
    expect(markup).toContain("Core Network");
    expect(markup).toContain(
      "Their access to this workspace and its diagrams ends.",
    );
    expect(markup).toContain(
      "Their past contributions, including discussions, revisions and decision notes, stay.",
    );
    expect(markup).toContain("Cancel");
    expect(markup).toContain("Remove member");
  });

  test("defaults focus to Cancel, blocks duplicate submits and keeps the row on failure", () => {
    expect(dialogSource).toContain("dialog.showModal()");
    expect(dialogSource).toMatch(
      /window\.requestAnimationFrame\(\(\) => cancelRef\.current\?\.focus\(\)\)/,
    );
    expect(dialogSource).toContain("onCancel={handleCancel}");
    expect(dialogSource).toContain("event.preventDefault()");
    expect(dialogSource).toContain("if (pendingRef.current) {");
    expect(dialogSource).toContain("disabled={submitting}");
    expect(dialogSource).toContain("dialogFocusTarget(\n");
    expect(dialogSource).toContain("fallbackFocusRef?.current ?? null");
    expect(dialogSource).toContain("fallbackFocusRef?:");
    const failureBranch = dialogSource.slice(
      dialogSource.indexOf("if (!result.ok)"),
      dialogSource.indexOf('closeReasonRef.current = "success"'),
    );
    expect(failureBranch).toContain("setFormError(result.error.message)");
    expect(failureBranch).not.toContain("onRemoved()");
    expect(failureBranch).not.toContain("dialogRef.current?.close()");
    expect(dialogSource).toContain("onRemoved();");
    expect(membersSource).toContain("removeMember(workspaceId, userId)");
    expect(membersSource).toContain("member.userId !== userId");
    expect(membersSource).toContain("fallbackFocusRef?.current?.focus()");
    expect(detailSource).toContain("workspaceName={state.workspace.name}");
    expect(contextSource).toContain("removeMemberRequest");
    expect(contextSource).toContain('"remove-member"');
  });

  test("shows Remove member only for eligible members to the owner", () => {
    const ownerMarkup = renderMembers("owner", {
      status: "ready",
      members: [OWNER_MEMBER, PLAIN_MEMBER],
    });
    const memberMarkup = renderMembers("member", {
      status: "ready",
      members: [OWNER_MEMBER, PLAIN_MEMBER],
    });
    const loadingMarkup = renderMembers("owner", { status: "loading" });

    expect(ownerMarkup.match(/aria-label="Remove /g) ?? []).toHaveLength(1);
    expect(ownerMarkup).toContain(
      'aria-label="Remove Member Person from Core Network"',
    );
    expect(ownerMarkup).not.toContain(
      'aria-label="Remove Owner Person from Core Network"',
    );
    expect(memberMarkup).not.toContain("Remove member");
    expect(memberMarkup).not.toContain('aria-label="Remove ');
    expect(loadingMarkup).not.toContain("Remove member");
    expect(membersSource).toContain(
      "canRemoveWorkspaceMember(role, member.role)",
    );
    expect(membersSource).toContain("<RemoveMemberDialog");
    expect(membersSource).toContain("workspaceName={workspaceName}");
    expect(membersSource).toContain(
      "onRemoved={() => onRemoved(member.userId)}",
    );
  });
});

describe("access revoked client state and editor", () => {
  test("parses ACCESS_REVOKED and treats access loss and close 4403 as terminal", () => {
    const frame = parseServerFrame(
      JSON.stringify({
        type: "error",
        opId: null,
        error: {
          code: "ACCESS_REVOKED",
          message: "Your access to this workspace was removed.",
        },
      }),
    );
    expect(frame.ok).toBe(true);
    if (frame.ok) {
      expect(frame.message).toMatchObject({
        type: "error",
        error: { code: "ACCESS_REVOKED" },
      });
    }
    expect(
      isTransientRealtimeFailure({
        reason: "access-revoked",
        code: "ACCESS_REVOKED",
        closeCode: null,
      }),
    ).toBe(false);
    expect(
      isTransientRealtimeFailure({
        reason: "connection-closed",
        code: null,
        closeCode: 4403,
      }),
    ).toBe(false);
  });

  test("clears graph and pending edits, stops reconnecting and offers Access removed status", async () => {
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 2,
      nodes: [
        {
          id: "node-core",
          type: "router",
          position: { x: 0, y: 0 },
          label: "Core",
        },
      ],
      edges: [],
    };
    let handlersRef: RealtimeTransportHandlers | null = null;
    let timerSets = 0;
    const factory: RealtimeTransportFactory = (handlers) => {
      handlersRef = handlers;
      const transport: RealtimeTransport = {
        send: () => {},
        close: () => {},
      };
      return transport;
    };
    const timers = {
      set: () => {
        timerSets += 1;
        return 1;
      },
      clear: () => {},
    };
    const editor = new LiveDiagramEditor({
      workspaceId: WORKSPACE_ID,
      diagramId: DIAGRAM_ID,
      userId: MEMBER_ID,
      transportFactory: factory,
      reconnect: {
        policy: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 20 },
        timers,
      },
    });
    editor.subscribe(() => {});
    editor.start();
    handlersRef!.onOpen();
    handlersRef!.onMessage(
      JSON.stringify({
        type: "snapshot",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 2,
        document,
      }),
    );
    expect(editor.getSnapshot().canEdit).toBe(true);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Racing" } },
      }),
    ).toBe(true);
    expect(editor.getSnapshot().saved).toBe(false);

    handlersRef!.onMessage(
      JSON.stringify({
        type: "error",
        opId: null,
        error: {
          code: "ACCESS_REVOKED",
          message: "Your access to this workspace was removed.",
        },
      }),
    );
    handlersRef!.onClose({ code: 4403, reason: "Workspace access removed" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("unavailable");
    expect(snapshot.unavailableReason).toBe("access-revoked");
    expect(snapshot.unavailableMessage).toBe(
      "Your access to this workspace was removed.",
    );
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.saved).toBe(false);
    expect(snapshot.document).toBeNull();
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.pendingOperationIds).toEqual([]);
    expect(snapshot.canReconnect).toBe(false);
    expect(snapshot.canResync).toBe(false);
    expect(snapshot.error).toMatchObject({
      kind: "access",
      code: "ACCESS_REVOKED",
    });
    expect(timerSets).toBe(0);
    const status = describeLiveStatus(snapshot);
    expect(status.text).toBe("Access removed");
    expect(status.tone).toBe("danger");
    expect(status.action).toBeNull();
    expect(status.detail).toContain(
      "You no longer have access to this workspace.",
    );
    editor.stop();
  });

  test("treats a 4403 close without an error frame as terminal access loss", async () => {
    let handlersRef: RealtimeTransportHandlers | null = null;
    const factory: RealtimeTransportFactory = (handlers) => {
      handlersRef = handlers;
      return { send: () => {}, close: () => {} };
    };
    const editor = new LiveDiagramEditor({
      workspaceId: WORKSPACE_ID,
      diagramId: DIAGRAM_ID,
      userId: MEMBER_ID,
      transportFactory: factory,
      reconnect: {
        policy: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 20 },
        timers: { set: () => 1, clear: () => {} },
      },
    });
    editor.start();
    handlersRef!.onOpen();
    handlersRef!.onMessage(
      JSON.stringify({
        type: "snapshot",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 2,
        document: {
          schemaVersion: 1,
          version: 2,
          nodes: [],
          edges: [],
        },
      }),
    );
    handlersRef!.onClose({ code: 4403, reason: "Workspace access removed" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const snapshot = editor.getSnapshot();
    expect(snapshot.unavailableReason).toBe("access-revoked");
    expect(snapshot.unavailableCode).toBe("ACCESS_REVOKED");
    expect(snapshot.closeCode).toBe(4403);
    expect(snapshot.document).toBeNull();
    expect(snapshot.canReconnect).toBe(false);
    editor.stop();
  });

  test("editor distinguishes access removal from deletion and clears review state with a workspace-list link", () => {
    expect(editorSource).toContain(
      'live?.unavailableReason === "access-revoked"',
    );
    expect(editorSource).toContain("Access removed");
    expect(editorSource).toContain(
      "You no longer have access to this workspace.",
    );
    expect(editorSource).toContain('to="/workspaces"');
    expect(editorSource).toContain("Back to all workspaces");
    expect(editorSource).toContain("setPreviewRevision(null)");
    expect(editorSource).toContain("setPropertyDraftDirty(false)");
    expect(editorSource).toContain("setPendingExitPath(null)");
    expect(editorSource).toContain(
      'live?.unavailableReason === "diagram-deleted"',
    );
    expect(editorSource).toContain("Diagram no longer available");
    expect(editorSource).toContain("to={`/workspaces/${workspaceId}`}");
  });
});
