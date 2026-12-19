import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { ApiResult } from "../api/client.ts";
import type {
  RealtimeTransport,
  RealtimeTransportFactory,
  RealtimeTransportHandlers,
} from "../realtime/index.ts";
import { LiveDiagramEditor } from "../diagrams/liveEditor.ts";
import { deleteWorkspace } from "../api/workspaces.ts";
import { canDeleteWorkspace } from "../workspaces/presentation.ts";
import { DeleteWorkspaceDialog } from "./DeleteWorkspaceDialog.tsx";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const dialogSource = readFileSync(
  new URL("./DeleteWorkspaceDialog.tsx", import.meta.url),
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("workspace deletion policy and API client", () => {
  test("allows only the workspace owner to delete a workspace", () => {
    expect(canDeleteWorkspace("owner")).toBe(true);
    expect(canDeleteWorkspace("member")).toBe(false);
  });

  test("sends DELETE to the workspace route and requires a 204 response", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await deleteWorkspace(WORKSPACE_ID);
    expect(result).toEqual({ ok: true, data: undefined });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}`,
      expect.objectContaining({
        method: "DELETE",
        credentials: "same-origin",
      }),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200 })),
    );
    const wrongStatus = await deleteWorkspace(WORKSPACE_ID);
    expect(wrongStatus.ok).toBe(false);
    if (!wrongStatus.ok) {
      expect(wrongStatus.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("returns member, outsider and failed-transaction errors unchanged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "FORBIDDEN",
                message: "Only the workspace owner can perform this action.",
              },
            }),
            { status: 403, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const forbidden = await deleteWorkspace(WORKSPACE_ID);
    expect(forbidden).toEqual({
      ok: false,
      error: {
        status: 403,
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "INTERNAL_ERROR",
                message: "Unexpected server error.",
              },
            }),
            { status: 500, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const failed = await deleteWorkspace(WORKSPACE_ID);
    expect(failed).toEqual({
      ok: false,
      error: {
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Unexpected server error.",
      },
    });
  });
});

describe("delete workspace dialog and owner-only action", () => {
  test("names the workspace and permanent removal scope with Cancel and Delete workspace", () => {
    const onDelete = async (): Promise<ApiResult<void>> => ({
      ok: true,
      data: undefined,
    });
    const markup = renderToStaticMarkup(
      createElement(DeleteWorkspaceDialog, {
        workspaceName: "Core Network",
        onDelete,
        onDeleted: () => {},
      }),
    );
    expect(markup).toContain('aria-label="Delete workspace Core Network"');
    expect(markup).toContain("Delete workspace</h2>");
    expect(markup).toContain("Core Network");
    expect(markup).toContain("permanently deleted");
    expect(markup).toContain("All its diagrams and review history");
    expect(markup).toContain("discussions, revisions and decision notes");
    expect(markup).toContain("Cancel");
    expect(markup).toContain("Delete workspace");
  });

  test("defaults focus to Cancel, supports Escape and focus restoration, and blocks duplicate submits", () => {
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
    expect(failureBranch).not.toContain("onDeleted()");
    expect(failureBranch).not.toContain("dialogRef.current?.close()");
  });

  test("shows one owner-only workspace action and returns to the workspace list", () => {
    expect(detailSource).toContain("canDeleteWorkspace(state.workspace.role)");
    expect(detailSource).toContain("<DeleteWorkspaceDialog");
    expect(detailSource).toContain("workspaceName={state.workspace.name}");
    expect(detailSource).toContain(
      "onDelete={() => deleteWorkspace(workspaceId)}",
    );
    expect(detailSource).toContain('onDeleted={() => navigate("/workspaces")}');
    expect((detailSource.match(/<DeleteWorkspaceDialog/g) ?? []).length).toBe(
      1,
    );

    expect(contextSource).toContain("deleteWorkspaceRequest");
    expect(contextSource).toContain('"delete-workspace"');
    expect(contextSource).toContain("workspace.id !== workspaceId");
  });
});

describe("workspace deletion terminal editor state and old links", () => {
  test("treats workspace DELETED as terminal and clears editable state without Saved", async () => {
    const document = {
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
      userId: USER_ID,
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
          code: "DELETED",
          message: "Workspace no longer available.",
        },
      }),
    );
    handlersRef!.onClose({ code: 4404, reason: "Diagram deleted" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("unavailable");
    expect(snapshot.unavailableReason).toBe("diagram-deleted");
    expect(snapshot.unavailableMessage).toBe("Workspace no longer available.");
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.saved).toBe(false);
    expect(snapshot.document).toBeNull();
    expect(snapshot.canReconnect).toBe(false);
    expect(snapshot.error).toMatchObject({ kind: "deleted", code: "DELETED" });
    expect(timerSets).toBe(0);
    editor.stop();
  });

  test("unavailable editor and old workspace routes offer a route to the workspace list", () => {
    expect(editorSource).toContain("Diagram no longer available");
    expect(editorSource).toContain("Back to workspace");
    expect(editorSource).toContain('to="/workspaces"');
    expect(editorSource).toContain("Back to all workspaces");
    expect(detailSource).toContain("Workspace unavailable");
    expect(detailSource).toContain("Back to All workspaces");
  });
});
