import type { RouteMatch } from "../router.tsx";

/**
 * Editor workspace navigation is deliberately transient: it is not a stored
 * preference, so every diagram entry and reload starts with it closed. Only
 * diagram routes use this closed-by-default surface; the dashboard keeps its
 * persistent workspace rail.
 */
export type EditorNavigationSurface = "overlay" | "sheet";

export type EditorNavigationCloseReason =
  "escape" | "close-button" | "outside" | "preview-open" | "inspector-sheet";

export const workspaceNavigationTriggerLabel = "Workspaces";
export const workspaceNavigationPanelLabel = "Workspace navigation";
export const workspaceNavigationCloseLabel = "Close workspace navigation";

export function usesEditorWorkspaceNavigation(
  routeKind: RouteMatch["kind"],
): boolean {
  return routeKind === "diagram";
}

export function initialEditorNavigationOpen(): boolean {
  return false;
}

export function toggleEditorNavigation(open: boolean): boolean {
  return !open;
}

export function editorNavigationSurface(
  desktop: boolean,
): EditorNavigationSurface {
  return desktop ? "overlay" : "sheet";
}

/** Only an explicit keyboard or Close dismissal moves focus back to the trigger. */
export function shouldRestoreWorkspaceTriggerFocus(
  reason: EditorNavigationCloseReason,
): boolean {
  return reason === "escape" || reason === "close-button";
}

/** Prefer the current workspace link, then All workspaces. */
export function workspaceNavigationFocusTarget(
  hasCurrentWorkspace: boolean,
): "current" | "all" {
  return hasCurrentWorkspace ? "current" : "all";
}

/**
 * Desktop outside dismissal closes the surface. A click that lands on the
 * graph is also swallowed so dismissing navigation cannot select or move a
 * node; every other outside target keeps its own focus and click behavior.
 */
export function resolveEditorNavigationOutsidePointer(input: {
  insidePanel: boolean;
  insideTrigger: boolean;
  insideCanvas: boolean;
}): { close: boolean; blockCanvasGesture: boolean } {
  if (input.insidePanel || input.insideTrigger) {
    return { close: false, blockCanvasGesture: false };
  }
  return { close: true, blockCanvasGesture: input.insideCanvas };
}

/**
 * Escape belongs to the navigation only while focus is in its trigger or
 * surface and no preview/native dialog is above it. That keeps the existing
 * revision-preview and dialog Escape behavior intact.
 */
export function resolveEditorNavigationEscape(input: {
  focusWithinNavigation: boolean;
  higherPriorityOverlayOpen: boolean;
}): boolean {
  return input.focusWithinNavigation && !input.higherPriorityOverlayOpen;
}
