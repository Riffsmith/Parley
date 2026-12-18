import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  editorNavigationSurface,
  initialEditorNavigationOpen,
  resolveEditorNavigationEscape,
  resolveEditorNavigationOutsidePointer,
  shouldRestoreWorkspaceTriggerFocus,
  toggleEditorNavigation,
  workspaceNavigationCloseLabel,
  workspaceNavigationFocusTarget,
  workspaceNavigationPanelLabel,
  workspaceNavigationTriggerLabel,
} from "./navigation.ts";

const appSource = readFileSync(
  fileURLToPath(new URL("../App.tsx", import.meta.url)),
  "utf8",
);
const shellSource = readFileSync(
  fileURLToPath(new URL("./AppShell.tsx", import.meta.url)),
  "utf8",
);
const listSource = readFileSync(
  fileURLToPath(new URL("./WorkspaceNavigationList.tsx", import.meta.url)),
  "utf8",
);
const createWorkspaceSource = readFileSync(
  fileURLToPath(new URL("./CreateWorkspaceDialog.tsx", import.meta.url)),
  "utf8",
);
const navigationSource = readFileSync(
  fileURLToPath(new URL("./EditorWorkspaceNavigation.tsx", import.meta.url)),
  "utf8",
);
const editorSource = readFileSync(
  fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
  "utf8",
);

describe("editor-only workspace navigation policy", () => {
  test("starts closed on every editor entry and toggles only local state", () => {
    expect(initialEditorNavigationOpen()).toBe(false);
    expect(toggleEditorNavigation(false)).toBe(true);
    expect(toggleEditorNavigation(true)).toBe(false);
  });

  test("uses a desktop overlay and a narrow modal sheet", () => {
    expect(editorNavigationSurface(true)).toBe("overlay");
    expect(editorNavigationSurface(false)).toBe("sheet");
  });

  test("focuses the current workspace link, falling back to All workspaces", () => {
    expect(workspaceNavigationFocusTarget(true)).toBe("current");
    expect(workspaceNavigationFocusTarget(false)).toBe("all");
  });

  test("restores trigger focus only for Escape and explicit Close", () => {
    expect(shouldRestoreWorkspaceTriggerFocus("escape")).toBe(true);
    expect(shouldRestoreWorkspaceTriggerFocus("close-button")).toBe(true);
    expect(shouldRestoreWorkspaceTriggerFocus("outside")).toBe(false);
    expect(shouldRestoreWorkspaceTriggerFocus("preview-open")).toBe(false);
    expect(shouldRestoreWorkspaceTriggerFocus("inspector-sheet")).toBe(false);
  });

  test("outside dismissal does not react to the panel or trigger, and blocks canvas gestures", () => {
    expect(
      resolveEditorNavigationOutsidePointer({
        insidePanel: true,
        insideTrigger: false,
        insideCanvas: false,
      }),
    ).toEqual({ close: false, blockCanvasGesture: false });
    expect(
      resolveEditorNavigationOutsidePointer({
        insidePanel: false,
        insideTrigger: true,
        insideCanvas: false,
      }),
    ).toEqual({ close: false, blockCanvasGesture: false });
    expect(
      resolveEditorNavigationOutsidePointer({
        insidePanel: false,
        insideTrigger: false,
        insideCanvas: false,
      }),
    ).toEqual({ close: true, blockCanvasGesture: false });
    expect(
      resolveEditorNavigationOutsidePointer({
        insidePanel: false,
        insideTrigger: false,
        insideCanvas: true,
      }),
    ).toEqual({ close: true, blockCanvasGesture: true });
  });

  test("Escape closes navigation only from within it and only when no higher overlay is open", () => {
    expect(
      resolveEditorNavigationEscape({
        focusWithinNavigation: true,
        higherPriorityOverlayOpen: false,
      }),
    ).toBe(true);
    expect(
      resolveEditorNavigationEscape({
        focusWithinNavigation: false,
        higherPriorityOverlayOpen: false,
      }),
    ).toBe(false);
    expect(
      resolveEditorNavigationEscape({
        focusWithinNavigation: true,
        higherPriorityOverlayOpen: true,
      }),
    ).toBe(false);
  });

  test("keeps the visible labels stable", () => {
    expect(workspaceNavigationTriggerLabel).toBe("Workspaces");
    expect(workspaceNavigationPanelLabel).toBe("Workspace navigation");
    expect(workspaceNavigationCloseLabel).toBe("Close workspace navigation");
  });
});

describe("editor-only shell wiring", () => {
  test("only non-editor protected routes mount the browsing shell", () => {
    expect(appSource).toMatch(
      /route.kind === "diagram" \? \([\s\S]*?<DiagramEditorPage[\s\S]*?\) : \(\s*<AppShell/,
    );
    expect(appSource).toContain("<WorkspacesPage />");
    expect(appSource).toContain("<WorkspaceDetailPage");
    expect(shellSource).toContain('<header className="relative z-20 h-14');
    expect(shellSource).toContain("lg:grid-cols-[160px_minmax(0,1fr)]");
    expect(shellSource).toContain("max-w-[1040px]");
    expect(shellSource).toContain("All workspaces");
    expect(shellSource).toContain(
      'aria-current={isIndex ? "page" : undefined}',
    );
    expect(shellSource).toContain("<EditorAccount");
    // The browsing rail no longer repeats the workspace roster or creation
    // action; the editor overlay/sheet keeps the shared list implementation.
    expect(shellSource).not.toContain("WorkspaceNavigationList");
    expect(shellSource).not.toContain("CreateWorkspaceDialog");
    expect(listSource).toContain('to="/workspaces"');
    expect(listSource).toContain(
      'aria-current={isCurrent ? "page" : undefined}',
    );
    expect(listSource).toContain("All workspaces");
  });

  test("the trigger and overlay live in the editor, outside the React Flow canvas", () => {
    expect(editorSource).toContain("<EditorWorkspaceNavigation");
    expect(editorSource).toContain("overlayHostRef={navigationOverlayHostRef}");
    expect(editorSource).toContain("previewOpen={previewRevision !== null}");
    expect(editorSource).toContain("onNavigate={requestExit}");
    expect(editorSource).toContain("data-parley-canvas");
    expect(editorSource).toContain("relative mt-3 grid");
    expect(editorSource).toContain(
      'className="pointer-events-none absolute inset-y-0 left-0 z-20 w-56"',
    );
    // The canvas stays mounted outside the navigation component and its host.
    expect(editorSource).toContain("<ReactFlow<ParleyNode, ParleyEdge>");
    expect(navigationSource).not.toContain("@xyflow/react");
    expect(navigationSource).not.toContain("fitView");
    expect(navigationSource).not.toContain("setViewport");
    expect(navigationSource).not.toContain("ReactFlow");
  });

  test("desktop overlay and narrow sheet keep separate accessible surfaces", () => {
    expect(navigationSource).toContain(
      "createPortal(overlay, overlayHostRef.current)",
    );
    expect(navigationSource).toContain('role="dialog"');
    expect(navigationSource).toContain(
      "aria-label={workspaceNavigationPanelLabel}",
    );
    expect(navigationSource).toContain('aria-haspopup="dialog"');
    expect(navigationSource).toContain("aria-expanded={open}");
    expect(navigationSource).toContain(
      "aria-controls={open ? panelId : undefined}",
    );
    expect(navigationSource).toContain("dialog.showModal()");
    expect(navigationSource).toContain("onCancel={(event) => {");
    expect(navigationSource).toContain("aria-labelledby={`${panelId}-title`}");
    expect(navigationSource).toContain("<span>Close</span>");
    expect(navigationSource).toContain('className="parley-dialog fixed');
    expect(navigationSource).toContain("overflow-y-auto");
    // The narrow sheet list leaves room for visible focus outlines inside
    // the scroll container at its edges.
    expect(navigationSource).toContain("min-h-0 flex-1 overflow-y-auto p-1");
    expect(createWorkspaceSource).toContain("New workspace");
    expect(navigationSource).toContain("WorkspaceNavigationList");
    expect(navigationSource).toContain("CreateWorkspaceDialog");
  });

  test("focus, Escape and outside dismissal are wired without history writes", () => {
    expect(navigationSource).toContain("triggerRef.current?.focus()");
    expect(navigationSource).toContain('a[aria-current="page"]');
    expect(navigationSource).toContain('a[href="/workspaces"]');
    expect(navigationSource).toContain(
      'document.addEventListener("pointerdown", onPointerDown, true)',
    );
    expect(navigationSource).toContain(
      'document.addEventListener("click", onClick, true)',
    );
    expect(navigationSource).toContain(
      'document.addEventListener("keydown", onKeyDown)',
    );
    expect(navigationSource).toContain("suppressCanvasClickRef.current = true");
    expect(navigationSource).toContain("event.preventDefault()");
    expect(navigationSource).toContain("event.stopPropagation()");
    expect(navigationSource).not.toContain("window.history");
    expect(navigationSource).not.toContain("pushState");
    expect(navigationSource).not.toContain("replaceState");
    // Workspace creation uses the editor's exit guard too, instead of calling
    // navigate directly and discarding unconfirmed changes.
    expect(navigationSource).not.toContain("useRouter");
    expect(navigationSource).toContain(
      "onNavigate(`/workspaces/${workspace.id}`)",
    );
    // The editor's existing document-capture anchor guard remains the sole
    // pending-work guard; navigation links stay ordinary anchors.
    expect(editorSource).toContain(
      'document.addEventListener("click", onAnchorClick, true)',
    );
    expect(editorSource).toContain("requestExit(url.pathname)");
    expect(navigationSource).toContain('closeNavigation("escape")');
    expect(navigationSource).toContain('closeNavigation("close-button")');
    expect(navigationSource).toContain('closeNavigation("outside")');
  });
});
