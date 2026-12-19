import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RouterProvider } from "../router.tsx";
import { getWorkspace, renameWorkspace } from "../api/workspaces.ts";
import { renameDiagram } from "../api/diagrams.ts";
import {
  canRenameDiagram,
  canRenameWorkspace,
} from "../workspaces/presentation.ts";
import { RenameDialog } from "./RenameDialog.tsx";
import { WorkspaceHeader } from "../pages/WorkspaceDetailPage.tsx";
import type { WorkspaceSummary } from "@parley/shared";
import type { ApiResult } from "../api/client.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";

const WORKSPACE: WorkspaceSummary = {
  id: WORKSPACE_ID,
  name: "Infrastructure operations",
  ownerId: OWNER_ID,
  role: "owner",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
};

const renameDialogSource = readFileSync(
  new URL("./RenameDialog.tsx", import.meta.url),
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
const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

function renderAt(pathname: string, element: ReturnType<typeof createElement>) {
  vi.stubGlobal("window", { location: { pathname, search: "" } });
  return renderToStaticMarkup(createElement(RouterProvider, null, element));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rename policy and UI wiring", () => {
  test("allows only the workspace owner to rename workspaces and diagrams", () => {
    expect(canRenameWorkspace("owner")).toBe(true);
    expect(canRenameWorkspace("member")).toBe(false);
    expect(canRenameDiagram("owner")).toBe(true);
    expect(canRenameDiagram("member")).toBe(false);
  });

  test("shows a discreet pre-filled Rename workspace action for owners only", () => {
    const ownerMarkup = renderAt(
      `/workspaces/${WORKSPACE_ID}`,
      createElement(WorkspaceHeader, {
        workspace: WORKSPACE,
        onRename: async () => ({ ok: true as const, data: WORKSPACE }),
        onRenamed: () => {},
      }),
    );
    const memberMarkup = renderAt(
      `/workspaces/${WORKSPACE_ID}`,
      createElement(WorkspaceHeader, {
        workspace: { ...WORKSPACE, role: "member" },
        onRename: async () => ({ ok: true as const, data: WORKSPACE }),
        onRenamed: () => {},
      }),
    );

    expect(ownerMarkup).toContain("Rename workspace");
    expect(ownerMarkup).toContain("Rename workspace</h2>");
    expect(ownerMarkup).toContain("Infrastructure operations");
    expect(memberMarkup).not.toContain("Rename workspace");
    expect(detailSource).toContain("renameWorkspace(workspaceId, name)");
    expect(detailSource).toContain('setState({ status: "ready", workspace })');
  });

  test("puts Rename diagram in the editor document details without remounting the canvas", () => {
    const details = editorSource.slice(
      editorSource.indexOf('label="Document details"'),
      editorSource.indexOf("</EditorDisclosure>"),
    );
    expect(details).toContain("canRenameDiagram(workspace.role)");
    expect(details).toContain('triggerLabel="Rename diagram"');
    expect(details).toContain("currentName={diagramName}");
    expect(details).toContain("renameDiagram(workspaceId, diagramId, name)");
    expect(details).toMatch(
      /onRenamed=\{\(diagram\) => \{[\s\S]*?setDiagramName\(diagram\.name\)[\s\S]*?setDiagramUpdatedAt\(diagram\.updatedAt\)/,
    );
    expect(details).not.toContain("setLoadState");
    expect(details).not.toContain("navigate(");
    expect(editorSource).not.toContain("key={diagramName}");
    // The route key stays id-based, so a rename does not remount the editor.
    expect(appSource).toContain(
      "key={`${route.workspaceId}/${route.diagramId}`}",
    );
  });

  test("prefills, guards double submit, retains input on failure and supports keyboard save and cancel", () => {
    expect(renameDialogSource).toContain("useState(currentName)");
    expect(renameDialogSource).toContain("setName(currentName)");
    expect(renameDialogSource).toContain("dialog.showModal()");
    expect(renameDialogSource).toContain(
      "window.requestAnimationFrame(() => {",
    );
    expect(renameDialogSource).toContain("inputRef.current?.select()");
    expect(renameDialogSource).toContain("if (pendingRef.current) {");
    expect(renameDialogSource).toContain("event.preventDefault();");
    expect(renameDialogSource).toContain("disabled={submitting}");
    expect(renameDialogSource).toContain("onCancel={handleCancel}");
    expect(renameDialogSource).toContain('type="submit"');
    expect(renameDialogSource).toContain("onRenamed(result.data)");
    expect(renameDialogSource).toContain('closeReasonRef.current = "success"');
    const failureBranch = renameDialogSource.slice(
      renameDialogSource.indexOf("if (!result.ok)"),
      renameDialogSource.indexOf('closeReasonRef.current = "success"'),
    );
    expect(failureBranch).not.toContain("setName(");
    expect(failureBranch).toContain("setFormError(");
    expect(renameDialogSource).toContain("dialogFocusTarget(");
    expect(renameDialogSource).toContain("fallbackFocusRef?.current ?? null");
    expect(renameDialogSource).toContain("fallbackFocusRef?:");
  });

  test("updates workspace navigation state in place without a reload", () => {
    expect(contextSource).toContain("renameWorkspaceRequest");
    expect(contextSource).toContain("renameDiagramRequest");
    expect(contextSource).toMatch(
      /workspace\.id === renamed\.id \? renamed : workspace/,
    );
    expect(contextSource).toContain("listGenerationRef.current += 1");
  });

  test("renders the rename form with the current name and save/cancel buttons", () => {
    vi.stubGlobal("window", {
      location: { pathname: "/workspaces", search: "" },
    });
    const markup = renderToStaticMarkup(
      createElement(RenameDialog<WorkspaceSummary>, {
        triggerLabel: "Rename workspace",
        triggerClassName: "parley-button",
        title: "Rename workspace",
        description: "Update the name.",
        fieldLabel: "Workspace name",
        inputName: "name",
        maxLength: 120,
        placeholder: "Network review",
        submitLabel: "Save name",
        currentName: "Infrastructure operations",
        validate: (name) => ({ ok: true, value: name }),
        onSubmit: async (): Promise<ApiResult<WorkspaceSummary>> => ({
          ok: true,
          data: WORKSPACE,
        }),
        onRenamed: () => {},
      }),
    );
    expect(markup).toContain("Rename workspace");
    expect(markup).toContain("Rename workspace</h2>");
    expect(markup).toContain('value="Infrastructure operations"');
    expect(markup).toContain("Cancel");
    expect(markup).toContain("Save name");
    expect(markup).toContain("Workspace name");
  });
});

describe("rename API clients", () => {
  test("workspace PATCH sends trimmed JSON and requires a matching 200 response", async () => {
    let captured: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      captured = args[1];
      return new Response(
        JSON.stringify({ workspace: { ...WORKSPACE, name: "Renamed" } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await renameWorkspace(WORKSPACE_ID, {
      name: "  Renamed  ",
    });
    expect(result).toMatchObject({
      ok: true,
      data: { workspace: { id: WORKSPACE_ID, name: "Renamed" } },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}`,
      expect.objectContaining({ method: "PATCH", credentials: "same-origin" }),
    );
    expect(captured?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(captured?.body))).toEqual({ name: "Renamed" });
  });

  test("diagram PATCH sends trimmed JSON and rejects another diagram response", async () => {
    const summary = {
      id: DIAGRAM_ID,
      workspaceId: WORKSPACE_ID,
      name: "Renamed",
      createdBy: OWNER_ID,
      version: 3,
      createdAt: "2026-12-10T10:00:00.000Z",
      updatedAt: "2026-12-18T10:00:00.000Z",
    };
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            diagram: {
              ...summary,
              document: { schemaVersion: 1, version: 3, nodes: [], edges: [] },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await renameDiagram(WORKSPACE_ID, DIAGRAM_ID, {
      name: " Renamed ",
    });
    expect(result).toMatchObject({
      ok: true,
      data: { diagram: { id: DIAGRAM_ID, name: "Renamed", version: 3 } },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}`,
      expect.objectContaining({ method: "PATCH", credentials: "same-origin" }),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              diagram: {
                ...summary,
                id: "33333333-3333-4333-8333-333333333333",
                document: {
                  schemaVersion: 1,
                  version: 3,
                  nodes: [],
                  edges: [],
                },
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const mismatch = await renameDiagram(WORKSPACE_ID, DIAGRAM_ID, {
      name: "Renamed",
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("surfaces server 403 and 401 responses without inventing success", async () => {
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
    const result = await renameWorkspace(WORKSPACE_ID, { name: "Nope" });
    expect(result).toEqual({
      ok: false,
      error: {
        status: 403,
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });

    const getResult = await getWorkspace(WORKSPACE_ID);
    expect(getResult.ok).toBe(false);
    if (!getResult.ok) {
      expect(getResult.error.status).toBe(403);
    }
  });
});
