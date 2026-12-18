import { diagramLimits } from "@parley/shared";
import {
  stencilNodeMinHeight,
  stencilNodeWidth,
  stencils,
} from "./stencils.ts";

export type StencilKey = keyof typeof stencils;

// Presentation order for the existing stencil catalogue.
export const paletteGroups = [
  {
    id: "network",
    name: "Network",
    stencilKeys: ["router", "switch", "firewall", "client", "load-balancer"],
  },
  {
    id: "services-data",
    name: "Services & data",
    stencilKeys: ["server", "api-service", "database", "queue", "worker"],
  },
  {
    id: "shapes-text",
    name: "Shapes & text",
    stencilKeys: ["rectangle", "ellipse", "diamond", "parallelogram", "text"],
  },
  {
    id: "uml",
    name: "UML",
    stencilKeys: ["component"],
  },
] as const satisfies readonly {
  id: string;
  name: string;
  stencilKeys: readonly StencilKey[];
}[];

export function paletteDisabledReason({
  canvasReady,
  editingLocked,
  atNodeLimit,
}: {
  canvasReady: boolean;
  editingLocked: boolean;
  atNodeLimit: boolean;
}): string | null {
  if (!canvasReady) {
    return "The canvas is not ready for insertion.";
  }
  if (editingLocked) {
    return "Editing is locked.";
  }
  if (atNodeLimit) {
    return `This diagram has reached the ${diagramLimits.maxNodes}-element limit. Delete an element to add another.`;
  }
  return null;
}

export function paletteFocusTarget(
  lastUsed: StencilKey | null,
  disabled: boolean,
): StencilKey | "return" {
  return disabled ? "return" : (lastUsed ?? paletteGroups[0].stencilKeys[0]);
}

export function isRepeatedPaletteActivation(
  key: string,
  repeat: boolean,
): boolean {
  return repeat && (key === "Enter" || key === " ");
}

export function paletteOutsidePointer(
  insidePicker: boolean,
  canvasGesture: boolean,
): "keep-open" | "close" | "block-gesture" {
  return insidePicker ? "keep-open" : canvasGesture ? "block-gesture" : "close";
}

type ScreenBounds = Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom">;

export function palettePlacementPane(
  pane: ScreenBounds,
  picker: ScreenBounds,
  zoom: number,
): { left: number; top: number; width: number; height: number } | null {
  const gap = 8;
  const bottom = { ...pane, top: Math.max(picker.bottom + gap, pane.top) };
  const right = { ...pane, left: Math.max(picker.right + gap, pane.left) };
  const overlaps =
    picker.left < pane.right &&
    picker.right > pane.left &&
    picker.top < pane.bottom &&
    picker.bottom > pane.top;
  const regions = overlaps ? [bottom, right] : [pane];
  for (const region of regions) {
    const width = region.right - region.left;
    const height = region.bottom - region.top;
    if (
      width >= stencilNodeWidth * zoom &&
      height >= stencilNodeMinHeight * zoom
    ) {
      return { left: region.left, top: region.top, width, height };
    }
  }
  return null;
}
