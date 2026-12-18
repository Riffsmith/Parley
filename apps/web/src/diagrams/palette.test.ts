import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { StencilPalette } from "./StencilPalette.tsx";
import {
  isRepeatedPaletteActivation,
  paletteDisabledReason,
  paletteFocusTarget,
  paletteGroups,
  paletteOutsidePointer,
  palettePlacementPane,
} from "./palette.ts";
import { stencils, stencilPlacement } from "./stencils.ts";

const pickerSource = readFileSync(
  new URL("./StencilPalette.tsx", import.meta.url),
  "utf8",
);
const pageSource = readFileSync(
  new URL("../pages/DiagramEditorPage.tsx", import.meta.url),
  "utf8",
);
const editorStyles = readFileSync(
  new URL("../styles/index.css", import.meta.url),
  "utf8",
);

function renderPicker(
  open: boolean,
  disabledReason: string | null = null,
  blocked = false,
) {
  return renderToStaticMarkup(
    createElement(StencilPalette, {
      open,
      blocked,
      disabledReason,
      placementError: false,
      onOpenChange: () => {},
      onPointerDown: () => {},
      onReturn: () => {},
      onAdd: () => false,
    }),
  );
}

describe("picker catalogue and disclosure", () => {
  test("opts the open picker into an opacity-only entrance for no-preference", () => {
    expect(renderPicker(false)).not.toContain("parley-stencil-picker");
    expect(renderPicker(true)).toMatch(
      /aria-label="Elements" class="parley-stencil-picker absolute top-full left-0/,
    );
    expect(editorStyles.match(/\.parley-stencil-picker\b/g)).toHaveLength(1);
    expect(editorStyles).toMatch(
      /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.parley-stencil-picker\s*\{\s*animation: parley-stencil-picker-enter 120ms ease-out;\s*\}\s*@keyframes parley-stencil-picker-enter\s*\{\s*from\s*\{\s*opacity: 0\.94;\s*\}\s*to\s*\{\s*opacity: 1;\s*\}\s*\}\s*\}/,
    );
    expect(pickerSource).not.toMatch(
      /onAnimation\w*|onTransition\w*|requestAnimationFrame|setTimeout/,
    );
  });

  test("shows one trigger and omits stencil buttons when closed", () => {
    const markup = renderPicker(false);
    expect(markup.match(/<button/g)).toHaveLength(1);
    expect(markup).toContain("Add element");
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("aria-controls=");
  });

  test("disables the trigger when another editor surface owns focus", () => {
    const markup = renderPicker(false, null, true);
    expect(markup).toMatch(/<button[^>]+disabled=""[^>]+aria-expanded="false"/);
    expect(pageSource).toContain("open={pickerOpen && !pickerBlocked}");
    expect(pageSource).toContain("blocked={pickerBlocked}");
  });

  test("renders each existing entry exactly once in group and stencil order", () => {
    const markup = renderPicker(true);
    expect(
      [...markup.matchAll(/aria-label="Add ([^"]+)"/g)].map(
        (match) => match[1],
      ),
    ).toEqual([
      "Router",
      "Switch",
      "Firewall",
      "Client",
      "Load balancer",
      "Server",
      "API service",
      "Database",
      "Queue",
      "Worker",
      "Rectangle",
      "Ellipse",
      "Diamond",
      "Parallelogram",
      "Text",
      "Component",
    ]);
    expect(
      [...markup.matchAll(/<p[^>]*>([^<]+)<\/p>/g)].map((match) => match[1]),
    ).toEqual(["Network", "Services &amp; data", "Shapes &amp; text", "UML"]);
    expect(markup.indexOf(">UML</p>")).toBeLessThan(
      markup.indexOf('aria-label="Add Component"'),
    );
    expect(markup.match(/<button/g)).toHaveLength(18);
    expect(markup.match(/aria-expanded=/g)).toHaveLength(1);
    expect(markup).not.toMatch(/role="menu(?:item)?"/);
    expect(markup).not.toContain("Component diagrams");
    const keys = paletteGroups.flatMap((group) => group.stencilKeys);
    expect(new Set(keys)).toEqual(new Set(Object.keys(stencils)));
    for (const key of keys) {
      const stencil = stencils[key];
      expect(stencil.defaultLabel).toBe(
        stencil.type === "shape" ? "" : stencil.name,
      );
    }
  });

  test("leaves a readable disabled catalogue and a reachable Return to canvas", () => {
    const markup = renderPicker(true, "Editing is locked.");
    expect(markup.match(/aria-disabled="true" tabindex="-1"/g)).toHaveLength(
      16,
    );
    expect(markup).toContain('role="status"');
    expect(markup).toContain("Editing is locked.");
    expect(markup).toMatch(/data-palette-focus="return" aria-describedby=/);
    expect(markup).toContain("Return to canvas");
  });

  test("reports canvas readiness before lock and differentiates lock and node limit", () => {
    expect(
      paletteDisabledReason({
        canvasReady: false,
        editingLocked: true,
        atNodeLimit: false,
      }),
    ).toBe("The canvas is not ready for insertion.");
    expect(
      paletteDisabledReason({
        canvasReady: true,
        editingLocked: true,
        atNodeLimit: true,
      }),
    ).toBe("Editing is locked.");
    expect(
      paletteDisabledReason({
        canvasReady: true,
        editingLocked: false,
        atNodeLimit: true,
      }),
    ).toContain("500-element limit");
    expect(
      paletteDisabledReason({
        canvasReady: true,
        editingLocked: false,
        atNodeLimit: false,
      }),
    ).toBeNull();
  });
});

describe("picker interaction policy", () => {
  test("suppresses repeat across trigger-to-item focus and leaves native activation to click", () => {
    for (const key of ["Enter", " "]) {
      expect(isRepeatedPaletteActivation(key, true)).toBe(true);
      expect(isRepeatedPaletteActivation(key, false)).toBe(false);
    }
    expect(isRepeatedPaletteActivation("Tab", true)).toBe(false);
    expect(pickerSource).toMatch(
      /isRepeatedPaletteActivation\(event.key, event.repeat\)\) \{\s*event.preventDefault\(\)/,
    );
    expect(pickerSource.match(/\bonAdd\(stencil,/g)).toHaveLength(1);
    expect(pickerSource).toMatch(
      /onClick=\{\(event\) => \{\s*const panel[\s\S]*!disabled &&[\s\S]*onAdd\(stencil, panel.getBoundingClientRect\(\)\)/,
    );
  });

  test("focuses Router first, remembers a successful item, and falls back when disabled", () => {
    expect(paletteFocusTarget(null, false)).toBe("router");
    expect(paletteFocusTarget("component", false)).toBe("component");
    expect(paletteFocusTarget("component", true)).toBe("return");
    expect(pickerSource).toMatch(
      /onAdd\(stencil, panel.getBoundingClientRect\(\)\)[\s\S]*lastUsedRef.current = key;\s*event.currentTarget.focus\(\{\s*preventScroll: true,?\s*\}\);/,
    );
    expect(pickerSource).toContain("list.scrollTop +=");
    expect(pickerSource).not.toContain("scrollIntoView");
  });

  test("uses the wrapper of both trigger and picker as the pointer boundary", () => {
    expect(pickerSource).toMatch(
      /return \(\s*<div\s+ref=\{rootRef\}\s+className="nokey"/,
    );
    expect(pickerSource).toMatch(
      /ref=\{triggerRef\}[\s\S]*?aria-controls=\{id\}[\s\S]*?<\/button>\s*<div id=\{id\} hidden=\{!open\}>\s*\{open \? \(\s*<div\s+ref=\{panelRef\}/,
    );
    expect(pickerSource).toContain("rootRef.current?.contains(target)");
    expect(pickerSource).toContain(
      'document.addEventListener("pointerdown", onOutsidePointerDown, true)',
    );
    expect(pickerSource).toMatch(
      /ref=\{listRef\}\s+className="[^"]*overflow-y-auto/,
    );
    expect(paletteOutsidePointer(true, false)).toBe("keep-open");
  });

  test("distinguishes outside controls from dismissing canvas gestures", () => {
    expect(paletteOutsidePointer(true, false)).toBe("keep-open");
    expect(paletteOutsidePointer(false, false)).toBe("close");
    expect(paletteOutsidePointer(false, true)).toBe("block-gesture");
    expect(pickerSource).toContain(
      'target.closest("[data-canvas-tools], .react-flow__controls")',
    );
    expect(pickerSource).toContain(
      'document.addEventListener("click", onClick, true)',
    );
    expect(pickerSource).toContain(
      'document.addEventListener("touchstart", onTouchStart, {',
    );
    expect(pickerSource).toContain('className="nokey"');
  });

  test("routes Escape to the trigger, Return to the canvas, and Tab outside normally", () => {
    expect(pickerSource).toMatch(
      /event.key === "Escape"[\s\S]*!event.defaultPrevented[\s\S]*event.stopPropagation\(\);\s*onOpenChange\(false\);\s*triggerRef.current\?\.focus\(\{ preventScroll: true \}\)/,
    );
    expect(pickerSource).toMatch(/onOpenChange\(false\);\s*onReturn\(\);/);
    expect(pageSource).toContain(
      "onReturn={() => canvasRef.current?.focus({ preventScroll: true })}",
    );
    expect(pickerSource).toContain(
      "!event.currentTarget.contains(event.relatedTarget)",
    );
    expect(pageSource).toContain(
      'previewRevision !== null || inspectorSurface === "sheet" || confirmExit',
    );
    expect(pageSource).toContain("onPointerDown={protectPropertyDraft}");
  });
});

describe("picker placement and editor wiring", () => {
  const canvas = { left: 10, top: 100, right: 352, bottom: 580 };
  const narrowPicker = { left: 10, top: 92, right: 282, bottom: 332 };

  test("places the whole scaled node below a picker that spans most of a narrow canvas", () => {
    const pane = palettePlacementPane(canvas, narrowPicker, 2);
    expect(pane).toEqual({ left: 10, top: 340, width: 342, height: 240 });
    expect(pane && stencilPlacement(pane, 2, 8, (point) => point)).toEqual({
      x: 26.5,
      y: 436,
    });
  });

  test("can place beside the picker if there is too little space below it", () => {
    expect(
      palettePlacementPane(
        { ...canvas, right: 850, bottom: 380 },
        narrowPicker,
        2,
      ),
    ).toEqual({ left: 290, top: 100, width: 560, height: 280 });
  });

  test("fails placement when neither clear region has room for a scaled node", () => {
    expect(
      palettePlacementPane({ ...canvas, bottom: 380 }, narrowPicker, 2),
    ).toBeNull();
  });

  test("keeps the existing placement and single live intent with readiness and limit guards", () => {
    const addHandler = pageSource.slice(
      pageSource.indexOf("function handleAddStencil"),
      pageSource.indexOf("function handlePropertyEdit"),
    );
    expect(pageSource).toContain("onAdd={handleAddStencil}");
    expect(addHandler).toContain("!snapshot?.canEdit");
    expect(addHandler).toContain("!flow?.viewportInitialized");
    expect(addHandler).toContain(
      "stencilLimitReached(snapshot.document?.nodes.length ?? 0)",
    );
    expect(addHandler).toContain("stencilPlacement(");
    expect(addHandler).toContain("flow.screenToFlowPosition");
    expect(addHandler).toMatch(/if \(position === null\) \{\s*return false;/);
    expect(addHandler.match(/enqueue\(/g)).toHaveLength(1);
    expect(addHandler).toContain("controller.enqueue(nodeCreateIntent(node))");
    expect(pickerSource).not.toMatch(/enqueue|fitView|setViewport/);
  });
});
