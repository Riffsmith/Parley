import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { DiagramDocument, DiagramSummary } from "@parley/shared";
import type {
  RealtimeTransport,
  RealtimeTransportFactory,
  RealtimeTransportHandlers,
} from "../realtime/index.ts";
import { parseServerFrame } from "../realtime/messages.ts";
import { isTransientRealtimeFailure } from "../realtime/reconnect.ts";
import { LiveDiagramEditor } from "../diagrams/liveEditor.ts";
import { describeLiveStatus } from "../diagrams/livePresentation.ts";
import { deleteDiagram } from "../api/diagrams.ts";
import type { ApiResult } from "../api/client.ts";
import { RouterProvider } from "../router.tsx";
import {
  canDeleteDiagram,
  canRenameDiagram,
  canRenameWorkspace,
} from "../workspaces/presentation.ts";
import { DeleteDiagramDialog } from "./DeleteDiagramDialog.tsx";
import { DiagramRegister } from "./DiagramsSection.tsx";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";
const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const DIAGRAM: DiagramSummary = {
  id: DIAGRAM_ID,
  workspaceId: WORKSPACE_ID,
  name: "Checkout topology",
  createdBy: OWNER_ID,
  version: 3,
  createdAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
};

const dialogSource = readFileSync(
  new URL("./DeleteDiagramDialog.tsx", import.meta.url),
  "utf8",
);
const diagramsSource = readFileSync(
  new URL("./DiagramsSection.tsx", import.meta.url),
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

describe("diagram deletion policy and API client", () => {
  test("allows only the workspace owner to delete diagrams", () => {
    expect(canDeleteDiagram("owner")).toBe(true);
    expect(canDeleteDiagram("member")).toBe(false);
    expect(canRenameDiagram("member")).toBe(false);
    expect(canRenameWorkspace("member")).toBe(false);
  });

  test("sends DELETE to the nested diagram route and requires a 204 response", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await deleteDiagram(WORKSPACE_ID, DIAGRAM_ID);
    expect(result).toEqual({ ok: true, data: undefined });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}`,
      expect.objectContaining({
        method: "DELETE",
        credentials: "same-origin",
      }),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200 })),
    );
    const wrongStatus = await deleteDiagram(WORKSPACE_ID, DIAGRAM_ID);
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
    const forbidden = await deleteDiagram(WORKSPACE_ID, DIAGRAM_ID);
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
    const failed = await deleteDiagram(WORKSPACE_ID, DIAGRAM_ID);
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

describe("delete diagram dialog and owner-only row action", () => {
  test("shows the diagram name and permanent removal scope with Cancel and Delete diagram", () => {
    const onDelete = async (): Promise<ApiResult<void>> => ({
      ok: true,
      data: undefined,
    });
    const markup = renderToStaticMarkup(
      createElement(DeleteDiagramDialog, {
        diagramName: "Checkout topology",
        onDelete,
        onDeleted: () => {},
      }),
    );
    expect(markup).toContain('aria-label="Delete diagram Checkout topology"');
    expect(markup).toContain(">Delete<");
    expect(markup).toContain("Delete diagram</h2>");
    expect(markup).toContain("Checkout topology");
    expect(markup).toContain("permanently deleted");
    expect(markup).toContain("drawing, discussions, revisions and");
    expect(markup).toContain("decision notes");
    expect(markup).toContain("Cancel");
    expect(markup).toContain("Delete diagram");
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

  test("renders one owner-only Delete action per row and preserves the register for members", () => {
    vi.stubGlobal("window", {
      location: {
        pathname: `/workspaces/${WORKSPACE_ID}`,
        search: "",
      },
    });
    const onDelete = async (): Promise<ApiResult<void>> => ({
      ok: true,
      data: undefined,
    });
    const renderRegister = (role?: "owner" | "member") =>
      renderToStaticMarkup(
        createElement(
          RouterProvider,
          null,
          createElement(DiagramRegister, {
            workspaceId: WORKSPACE_ID,
            diagrams: [DIAGRAM],
            role,
            onDelete,
            onDeleted: () => {},
          }),
        ),
      );
    const ownerMarkup = renderRegister("owner");
    expect(
      ownerMarkup.match(/aria-label="Delete diagram /g) ?? [],
    ).toHaveLength(1);
    expect(ownerMarkup).toContain(
      'aria-label="Delete diagram Checkout topology"',
    );

    const memberMarkup = renderRegister("member");
    expect(memberMarkup).not.toContain("Delete diagram");
    expect(memberMarkup).toContain("Checkout topology");

    const legacyMarkup = renderRegister();
    expect(legacyMarkup).not.toContain("Delete diagram");

    expect(diagramsSource).toContain("canDeleteDiagram(role)");
    expect(diagramsSource).toContain(
      "onDelete={(diagramId) => deleteDiagram(workspaceId, diagramId)}",
    );
    expect(diagramsSource).toContain("diagrams: current.diagrams.filter(");
    expect(diagramsSource).toContain("fallbackFocusRef?.current?.focus()");
    expect(detailSource).toContain("role={state.workspace.role}");
    expect(contextSource).toContain("deleteDiagramRequest");
    expect(contextSource).toContain('"delete-diagram"');
  });
});

describe("deleted diagram client state and unavailable route", () => {
  test("parses the terminal DELETED error and treats deletion and 4404 as non-transient", () => {
    const frame = parseServerFrame(
      JSON.stringify({
        type: "error",
        opId: null,
        error: { code: "DELETED", message: "Diagram no longer available." },
      }),
    );
    expect(frame.ok).toBe(true);
    if (frame.ok) {
      expect(frame.message).toMatchObject({
        type: "error",
        error: { code: "DELETED" },
      });
    }
    expect(
      isTransientRealtimeFailure({
        reason: "diagram-deleted",
        code: "DELETED",
        closeCode: null,
      }),
    ).toBe(false);
    expect(
      isTransientRealtimeFailure({
        reason: "connection-closed",
        code: null,
        closeCode: 4404,
      }),
    ).toBe(false);
  });

  test("leaves editable state, clears local drafts and never schedules reconnects after DELETED", async () => {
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
    const sent: string[] = [];
    let handlersRef: RealtimeTransportHandlers | null = null;
    let timerSets = 0;
    const factory: RealtimeTransportFactory = (handlers) => {
      handlersRef = handlers;
      const transport: RealtimeTransport = {
        send: (raw) => sent.push(raw),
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
        error: { code: "DELETED", message: "Diagram no longer available." },
      }),
    );
    handlersRef!.onClose({ code: 4404, reason: "Diagram deleted" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("unavailable");
    expect(snapshot.unavailableReason).toBe("diagram-deleted");
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.saved).toBe(false);
    expect(snapshot.document).toBeNull();
    expect(snapshot.canReconnect).toBe(false);
    expect(snapshot.error).toMatchObject({
      kind: "deleted",
      code: "DELETED",
    });
    expect(timerSets).toBe(0);
    const status = describeLiveStatus(snapshot);
    expect(status.text).toBe("Diagram no longer available");
    expect(status.action).toBeNull();
    editor.stop();
  });

  test("shows the unavailable state and a workspace route for a deleted or missing diagram", () => {
    expect(editorSource).toContain("Diagram no longer available");
    expect(editorSource).toContain("Back to workspace");
    expect(editorSource).toContain("to={`/workspaces/${workspaceId}`}");
    expect(editorSource).toContain(
      'loadState.source === "diagram" &&\n      loadState.error.status === 404',
    );
    expect(editorSource).toContain(
      'live?.unavailableReason === "diagram-deleted"',
    );
  });
});
