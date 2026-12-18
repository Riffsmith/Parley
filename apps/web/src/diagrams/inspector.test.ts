import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  initialInspectorPreference,
  initialInspectorSheetOpen,
  inspectorCanDock,
  inspectorCloseLabel,
  inspectorDockGapPx,
  inspectorDockWidthPx,
  inspectorHideLabel,
  inspectorMinCanvasWidthPx,
  inspectorOpenFocusTarget,
  inspectorPanelFieldLabel,
  inspectorPanelLabels,
  inspectorPanelOptions,
  inspectorPanels,
  inspectorPreferenceKey,
  inspectorSurfaceFor,
  inspectorTriggerLabel,
  isInspectorPanel,
  parseInspectorPreference,
  previewCloseFocusTarget,
  readInspectorPreference,
  resolveInspectorDockEscape,
  shouldRestoreInspectorTriggerFocus,
  writeInspectorPreference,
  type InspectorPreferenceStorage,
} from "./inspector.ts";

function memoryStorage(
  options: { throwOnRead?: boolean; throwOnWrite?: boolean } = {},
) {
  const values = new Map<string, string>();
  const storage: InspectorPreferenceStorage = {
    getItem(key) {
      if (options.throwOnRead) {
        throw new Error("storage unavailable");
      }
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      if (options.throwOnWrite) {
        throw new Error("storage unavailable");
      }
      values.set(key, value);
    },
  };
  return { storage, values };
}

const pageSource = readFileSync(
  fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
  "utf8",
);
const inspectorSource = readFileSync(
  fileURLToPath(new URL("./inspector.ts", import.meta.url)),
  "utf8",
);
const propertiesSource = readFileSync(
  fileURLToPath(new URL("./DiagramProperties.tsx", import.meta.url)),
  "utf8",
);
const historySource = readFileSync(
  fileURLToPath(new URL("./DiagramHistory.tsx", import.meta.url)),
  "utf8",
);
const decisionsSource = readFileSync(
  fileURLToPath(new URL("./DiagramDecisions.tsx", import.meta.url)),
  "utf8",
);
const navigationSource = readFileSync(
  fileURLToPath(
    new URL("../components/EditorWorkspaceNavigation.tsx", import.meta.url),
  ),
  "utf8",
);
const canvasNodeSource = readFileSync(
  fileURLToPath(new URL("./ParleyCanvasNode.tsx", import.meta.url)),
  "utf8",
);
const resizeContextSource = readFileSync(
  fileURLToPath(new URL("./nodeResizeContext.ts", import.meta.url)),
  "utf8",
);

function sourceBetween(start: string, end: string): string {
  const first = pageSource.indexOf(start);
  const last = pageSource.indexOf(end, first + start.length);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(last).toBeGreaterThan(first);
  return pageSource.slice(first, last);
}

describe("inspector presentation policy", () => {
  test("starts closed on Properties and exposes four labeled destinations", () => {
    expect(initialInspectorPreference()).toEqual({
      visible: false,
      panel: "properties",
    });
    expect(initialInspectorSheetOpen()).toBe(false);
    expect(inspectorPanels).toEqual([
      "properties",
      "comments",
      "history",
      "decisions",
    ]);
    expect(inspectorPanelOptions.map((option) => option.label)).toEqual([
      "Properties",
      "Comments",
      "History",
      "Decisions",
    ]);
    expect(isInspectorPanel("decisions")).toBe(true);
    expect(isInspectorPanel("constructor")).toBe(false);
    expect(isInspectorPanel("unknown")).toBe(false);
    expect(isInspectorPanel(2)).toBe(false);
  });

  test("keeps visible labels stable", () => {
    expect(inspectorTriggerLabel).toBe("Inspector");
    expect(inspectorPanelFieldLabel).toBe("Panel");
    expect(inspectorHideLabel).toBe("Hide inspector");
    expect(inspectorCloseLabel).toBe("Close inspector");
    expect(inspectorPanelLabels).toEqual({
      properties: "Properties",
      comments: "Comments",
      history: "History",
      decisions: "Decisions",
    });
  });

  test("rejects malformed stored preferences", () => {
    expect(parseInspectorPreference(null)).toEqual(
      initialInspectorPreference(),
    );
    expect(parseInspectorPreference("closed")).toEqual(
      initialInspectorPreference(),
    );
    expect(
      parseInspectorPreference({ visible: "true", panel: "history" }),
    ).toEqual(initialInspectorPreference());
    expect(
      parseInspectorPreference({ visible: true, panel: "unknown" }),
    ).toEqual(initialInspectorPreference());
    expect(parseInspectorPreference({ visible: true })).toEqual(
      initialInspectorPreference(),
    );
    expect(
      parseInspectorPreference({
        visible: true,
        panel: "decisions",
        extra: "ignored",
      }),
    ).toEqual({ visible: true, panel: "decisions" });
  });

  test("remembers visibility and panel per signed-in user in one browser", () => {
    const { storage, values } = memoryStorage();
    expect(inspectorPreferenceKey("user-a")).toBe(
      "parley:editor:inspector:user-a",
    );
    expect(readInspectorPreference("user-a", storage)).toEqual(
      initialInspectorPreference(),
    );

    writeInspectorPreference(
      "user-a",
      { visible: true, panel: "history" },
      storage,
    );
    writeInspectorPreference(
      "user-b",
      { visible: false, panel: "comments" },
      storage,
    );
    expect(readInspectorPreference("user-a", storage)).toEqual({
      visible: true,
      panel: "history",
    });
    expect(readInspectorPreference("user-b", storage)).toEqual({
      visible: false,
      panel: "comments",
    });
    expect(values.get(inspectorPreferenceKey("user-a"))).toBe(
      JSON.stringify({ visible: true, panel: "history" }),
    );

    // Signed-out and malformed values fall back without touching storage.
    writeInspectorPreference(
      null,
      { visible: true, panel: "comments" },
      storage,
    );
    expect(
      readInspectorPreference("user-a", {
        getItem: () => "{not json",
        setItem: () => undefined,
      }),
    ).toEqual(initialInspectorPreference());
    expect(
      readInspectorPreference("user-a", {
        getItem: () => JSON.stringify({ visible: true, panel: "bogus" }),
        setItem: () => undefined,
      }),
    ).toEqual(initialInspectorPreference());
    expect(
      readInspectorPreference(
        "user-a",
        memoryStorage({ throwOnRead: true }).storage,
      ),
    ).toEqual(initialInspectorPreference());
    expect(() =>
      writeInspectorPreference(
        "user-a",
        { visible: true, panel: "decisions" },
        memoryStorage({ throwOnWrite: true }).storage,
      ),
    ).not.toThrow();
  });

  test("docks only when 560px of drawing width remains beside the 320px dock and 12px gap", () => {
    expect(inspectorDockWidthPx).toBe(320);
    expect(inspectorDockGapPx).toBe(12);
    expect(inspectorMinCanvasWidthPx).toBe(560);
    expect(inspectorCanDock(320 + 12 + 560)).toBe(true);
    expect(inspectorCanDock(320 + 12 + 559.99)).toBe(false);
    expect(inspectorCanDock(Number.NaN)).toBe(false);
    expect(inspectorCanDock(Number.POSITIVE_INFINITY)).toBe(false);
  });

  test("uses a dock only on desktop and a transient sheet on narrow entry", () => {
    expect(
      inspectorSurfaceFor({
        canDock: true,
        desktopVisible: true,
        sheetOpen: false,
      }),
    ).toBe("dock");
    expect(
      inspectorSurfaceFor({
        canDock: true,
        desktopVisible: false,
        sheetOpen: true,
      }),
    ).toBe("closed");
    expect(
      inspectorSurfaceFor({
        canDock: false,
        desktopVisible: true,
        sheetOpen: false,
      }),
    ).toBe("closed");
    expect(
      inspectorSurfaceFor({
        canDock: false,
        desktopVisible: true,
        sheetOpen: true,
      }),
    ).toBe("sheet");
    expect(
      inspectorSurfaceFor({
        canDock: false,
        desktopVisible: false,
        sheetOpen: true,
      }),
    ).toBe("sheet");
  });

  test("routes open, F2 and preview-close focus to explicit targets", () => {
    expect(
      inspectorOpenFocusTarget({
        viaPropertiesShortcut: false,
        editingAvailable: true,
      }),
    ).toBe("selector");
    expect(
      inspectorOpenFocusTarget({
        viaPropertiesShortcut: true,
        editingAvailable: true,
      }),
    ).toBe("label");
    expect(
      inspectorOpenFocusTarget({
        viaPropertiesShortcut: true,
        editingAvailable: false,
      }),
    ).toBe("heading");

    expect(
      previewCloseFocusTarget({
        openerPanel: "history",
        activePanel: "history",
        surfaceOpen: true,
      }),
    ).toBe("opener");
    expect(
      previewCloseFocusTarget({
        openerPanel: "history",
        activePanel: "decisions",
        surfaceOpen: true,
      }),
    ).toBe("selector");
    expect(
      previewCloseFocusTarget({
        openerPanel: null,
        activePanel: "properties",
        surfaceOpen: true,
      }),
    ).toBe("selector");
    expect(
      previewCloseFocusTarget({
        openerPanel: "decisions",
        activePanel: "decisions",
        surfaceOpen: false,
      }),
    ).toBe("trigger");
  });

  test("restores trigger focus only for explicit dismissal and scopes dock Escape", () => {
    expect(shouldRestoreInspectorTriggerFocus("escape")).toBe(true);
    expect(shouldRestoreInspectorTriggerFocus("hide")).toBe(true);
    expect(shouldRestoreInspectorTriggerFocus("close-button")).toBe(true);
    expect(shouldRestoreInspectorTriggerFocus("toggle")).toBe(true);
    expect(shouldRestoreInspectorTriggerFocus("preview-open")).toBe(false);
    expect(shouldRestoreInspectorTriggerFocus("breakpoint")).toBe(false);

    expect(
      resolveInspectorDockEscape({
        focusWithinInspector: true,
        higherPriorityOverlayOpen: false,
        defaultPrevented: false,
      }),
    ).toBe(true);
    expect(
      resolveInspectorDockEscape({
        focusWithinInspector: false,
        higherPriorityOverlayOpen: false,
        defaultPrevented: false,
      }),
    ).toBe(false);
    expect(
      resolveInspectorDockEscape({
        focusWithinInspector: true,
        higherPriorityOverlayOpen: true,
        defaultPrevented: false,
      }),
    ).toBe(false);
    expect(
      resolveInspectorDockEscape({
        focusWithinInspector: true,
        higherPriorityOverlayOpen: false,
        defaultPrevented: true,
      }),
    ).toBe(false);
  });
});

describe("inspector editor wiring", () => {
  test("uses one always-mounted dialog, a stable trigger and a native Panel selector", () => {
    expect(pageSource.match(/<dialog\b/g)).toHaveLength(1);
    expect(pageSource).toContain("ref={inspectorDialogRef}");
    expect(pageSource).toContain('id="diagram-inspector"');
    expect(pageSource).toContain('hidden={inspectorSurface === "closed"}');
    expect(pageSource).toContain("dialog.show()");
    expect(pageSource).toContain("dialog.showModal()");
    expect(pageSource).toContain("dialog.close()");
    expect(pageSource).toContain('aria-labelledby="diagram-inspector-heading"');

    expect(pageSource).toContain("ref={inspectorTriggerRef}");
    expect(pageSource).toContain('aria-controls="diagram-inspector"');
    expect(pageSource).toContain(
      'aria-expanded={inspectorSurface !== "closed"}',
    );
    expect(pageSource).toContain("<span>{inspectorTriggerLabel}</span>");

    expect(pageSource).toContain('id="diagram-inspector-panel"');
    expect(pageSource).toContain("inspectorPanelOptions.map");
    expect(pageSource).toContain("isInspectorPanel(value)");
    expect(pageSource).toContain(
      '<span className="parley-label">{inspectorPanelFieldLabel}</span>',
    );
    expect(pageSource).toContain(
      'inspectorSurface === "sheet" ? "Close" : "Hide"',
    );
    expect(pageSource).not.toContain("inspectorTab");
    expect(pageSource).not.toContain("aria-pressed");
  });

  test("measures the grid before passive init and applies the 320px dock from the right", () => {
    expect(pageSource).toContain("useLayoutEffect");
    expect(pageSource).toContain("ResizeObserver(measure)");
    expect(pageSource).toContain("inspectorCanDock(");
    expect(pageSource).toContain('"grid-cols-[minmax(0,1fr)_320px]"');
    expect(pageSource).toContain('"grid-cols-[minmax(0,1fr)]"');
    expect(pageSource).toContain("gap-[12px]");
    expect(pageSource).toContain("lg:grid-rows-[minmax(0,1fr)]");
    // The dock body scrolls internally even in the 892–1023px band where the
    // dock is allowed but the editor grid is not yet height-constrained.
    expect(pageSource).toContain("max-h-[calc(100vh-2rem)]");
    expect(pageSource).toContain(
      "inspectorSurfaceFor({\n    canDock: inspectorLayout.canDock,\n    desktopVisible: inspectorLayout.dockOpen,\n    sheetOpen,\n  })",
    );
    // Panel layout changes never call Fit or mutate the viewport explicitly.
    expect(pageSource).not.toMatch(/\bfitView\s*\(/);
    expect(pageSource).not.toContain("setViewport");
  });

  test("defers layout changes while canvas gestures are active", () => {
    expect(pageSource).toContain('onMoveStart={() => beginGesture("move")}');
    expect(pageSource).toContain('onMoveEnd={() => endGesture("move")}');
    expect(pageSource).toContain(
      'onNodeDragStart={() => beginGesture("node-drag")}',
    );
    expect(pageSource).toContain(
      'onSelectionDragStart={() => beginGesture("selection-drag")}',
    );
    expect(pageSource).toContain(
      'onSelectionDragStop={() => endGesture("selection-drag")}',
    );
    expect(pageSource).toContain(
      'onSelectionStart={() => beginGesture("selection")}',
    );
    expect(pageSource).toContain(
      'onSelectionEnd={() => endGesture("selection")}',
    );
    expect(pageSource).toContain(
      'onConnectStart={() => beginGesture("connect")}',
    );
    expect(pageSource).toContain('onConnectEnd={() => endGesture("connect")}');
    expect(pageSource).toContain("if (activeGesturesRef.current.size > 0)");
    expect(pageSource).toContain("pendingLayoutRef.current = true");
    expect(pageSource).toContain("handleNodeResizeStart");
    expect(pageSource).toContain("onResizeStart: handleNodeResizeStart");
    expect(canvasNodeSource).toContain(
      "onResizeStart={() => resizeContext.onResizeStart(id)}",
    );
    expect(resizeContextSource).toContain(
      "onResizeStart: (nodeId: string) => void",
    );
  });

  test("UI panel and visibility changes enqueue no graph edits", () => {
    const open = sourceBetween(
      "const openInspector = useCallback(",
      "useEffect(() => {\n    const request = pendingFocusRef.current;",
    );
    const dismiss = sourceBetween(
      "const dismissInspector = useCallback(",
      "const openInspector = useCallback(",
    );
    const panelChange = sourceBetween(
      "function handleInspectorPanelChange(",
      "const handlePreviewChange = useCallback(",
    );
    for (const source of [open, dismiss, panelChange]) {
      expect(source).not.toContain("enqueue");
      expect(source).not.toContain("setFlowDraft");
      expect(source).not.toContain("updatePresence");
      expect(source).not.toContain("navigate(");
      expect(source).not.toContain("pushState");
      expect(source).not.toContain("replaceState");
    }
    expect(inspectorSource).not.toContain("fetch(");
    expect(inspectorSource).not.toContain("WebSocket");
    expect(inspectorSource).not.toContain(".enqueue");
    expect(inspectorSource).not.toContain("updatePresence");
  });

  test("keeps all panel content mounted and hidden outside the inspector", () => {
    for (const [panel, component] of [
      ["properties", "<DiagramProperties"],
      ["comments", "<DiagramComments"],
      ["history", "<DiagramHistory"],
      ["decisions", "<DiagramDecisions"],
    ] as const) {
      expect(pageSource).toContain(component);
      expect(pageSource).toMatch(
        new RegExp(
          `inspectorPanel === "${panel}"\\s*\\?\\s*"flex min-w-0 flex-col"\\s*:\\s*"hidden"`,
        ),
      );
    }
    expect(pageSource).toContain("min-h-0 min-w-0 flex-1 overflow-y-auto p-3");
    expect(pageSource).toContain("headingRef={historyHeadingRef}");
    expect(pageSource).toContain("headingRef={decisionsHeadingRef}");
  });

  test("never stacks the Workspaces modal sheet with the Inspector modal sheet", () => {
    expect(pageSource).toContain('sheetBlocked={inspectorSurface === "sheet"}');
    expect(navigationSource).toContain(
      'if (sheetBlocked && open && surface === "sheet")',
    );
    expect(navigationSource).toContain('closeNavigation("inspector-sheet")');
    expect(navigationSource).toContain(
      'if (open && surface === "sheet" && !sheetBlocked)',
    );
    expect(navigationSource).toContain(
      '{open && surface === "sheet" && !sheetBlocked ? (',
    );
    // Non-modal inspector dock does not block desktop navigation Escape or
    // outside dismissal; only nested modal dialogs take priority.
    expect(navigationSource).toContain('dialog.matches(":modal")');
  });

  test("suppresses hide-time Properties blur while preserving drafts", () => {
    expect(pageSource).toContain("const suspendBlurCommitRef = useRef(false)");
    expect(pageSource).toContain("suspendBlurCommitRef.current = true");
    expect(pageSource).toContain("suspendBlurCommitRef.current = false");
    expect(pageSource).toContain("activeElement.blur()");
    expect(pageSource).toContain("scheduleBlurSuppressionReset");
    expect(propertiesSource).toContain(
      "onBlur={() => commitLabel(suspendBlurCommitRef.current)}",
    );
    expect(propertiesSource).toContain("commitPropertyTextOnBlur");
    expect(propertiesSource).toContain("commitLabel();");
    expect(propertiesSource).toContain(
      "onDraftChange(labelDirty || customOpen)",
    );
    expect(propertiesSource).toContain(
      "key={`${selection.kind}:${selection.element.id}`}",
    );
  });

  test("wires explicit open, dismissal, F2 and preview-close focus routing", () => {
    expect(pageSource).toContain('pendingFocusRef.current = "selector"');
    expect(pageSource).toContain("inspectorTriggerRef.current?.focus()");
    expect(pageSource).toContain("inspectorSelectorRef.current?.focus()");
    expect(pageSource).toContain("label.setSelectionRange(end, end)");
    expect(pageSource).toContain("inspectorOpenFocusTarget({");
    expect(pageSource).toContain("previewCloseFocusTarget({");
    expect(pageSource).toContain('case "history-heading":');
    expect(pageSource).toContain('case "decisions-heading":');
    expect(historySource).not.toContain("headingRef.current?.focus()");
    expect(decisionsSource).not.toContain("headingRef.current?.focus()");
    expect(pageSource).toContain(
      "onPreviewChange={handleHistoryPreviewChange}",
    );
    expect(pageSource).toContain(
      "onPreviewChange={handleDecisionsPreviewChange}",
    );
    expect(pageSource).toContain(
      'visible={\n                      inspectorSurface !== "closed" &&\n                      inspectorPanel === "decisions"\n                    }',
    );
  });

  test("keeps Escape with the innermost surface and native modal sheet", () => {
    expect(pageSource).toContain("onCancel={(event) => {");
    expect(pageSource).toContain('dismissInspector("escape")');
    expect(pageSource).toContain("resolveInspectorDockEscape({");
    expect(pageSource).toContain(
      'document.addEventListener("keydown", onKeyDown)',
    );
    expect(pageSource).toContain("inspectorTriggerRef.current === active");
    expect(pageSource).toContain(
      'document.getElementById("revision-preview-heading")',
    );
    expect(pageSource).toContain('item !== dialog && item.matches(":modal")');
  });
});
