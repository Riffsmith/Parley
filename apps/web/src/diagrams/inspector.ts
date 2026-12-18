/**
 * Editor inspector presentation policy. Everything here is local UI state:
 * panel choice and desktop visibility are remembered per signed-in user in
 * this browser only and are never sent over the network or written into the
 * diagram document.
 */
export type InspectorPanel =
  "properties" | "comments" | "history" | "decisions";

export const inspectorPanels: readonly InspectorPanel[] = [
  "properties",
  "comments",
  "history",
  "decisions",
];

export const inspectorPanelLabels: Record<InspectorPanel, string> = {
  properties: "Properties",
  comments: "Comments",
  history: "History",
  decisions: "Decisions",
};

export const inspectorPanelOptions: readonly {
  value: InspectorPanel;
  label: string;
}[] = inspectorPanels.map((panel) => ({
  value: panel,
  label: inspectorPanelLabels[panel],
}));

export type InspectorSurface = "closed" | "dock" | "sheet";

export type InspectorCloseReason =
  "escape" | "hide" | "close-button" | "toggle" | "preview-open" | "breakpoint";

export type InspectorPreference = {
  visible: boolean;
  panel: InspectorPanel;
};

export type InspectorPreferenceStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

export type InspectorPreferenceFocusTarget = "selector" | "label" | "heading";

export type InspectorPreviewCloseFocusTarget =
  "opener" | "selector" | "trigger";

export const inspectorTriggerLabel = "Inspector";
export const inspectorSurfaceLabel = "Inspector";
export const inspectorPanelFieldLabel = "Panel";
export const inspectorHideLabel = "Hide inspector";
export const inspectorCloseLabel = "Close inspector";

/** Proposed starting dimensions: a 320px dock with a 12px grid gap. */
export const inspectorDockWidthPx = 320;
export const inspectorDockGapPx = 12;
export const inspectorMinCanvasWidthPx = 560;

export function initialInspectorPreference(): InspectorPreference {
  return { visible: false, panel: "properties" };
}

export function initialInspectorSheetOpen(): boolean {
  return false;
}

export function isInspectorPanel(value: unknown): value is InspectorPanel {
  return (
    typeof value === "string" && Object.hasOwn(inspectorPanelLabels, value)
  );
}

export function parseInspectorPreference(value: unknown): InspectorPreference {
  if (typeof value !== "object" || value === null) {
    return initialInspectorPreference();
  }
  const record = value as Record<string, unknown>;
  if (typeof record.visible !== "boolean" || !isInspectorPanel(record.panel)) {
    return initialInspectorPreference();
  }
  return { visible: record.visible, panel: record.panel };
}

/** Remembered per signed-in user in this browser only. */
export function inspectorPreferenceKey(userId: string): string {
  return `parley:editor:inspector:${userId}`;
}

function defaultInspectorStorage(): InspectorPreferenceStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readInspectorPreference(
  userId: string | null,
  storage: InspectorPreferenceStorage | null = defaultInspectorStorage(),
): InspectorPreference {
  if (userId === null || userId === "" || storage === null) {
    return initialInspectorPreference();
  }
  try {
    const raw = storage.getItem(inspectorPreferenceKey(userId));
    if (raw === null) {
      return initialInspectorPreference();
    }
    return parseInspectorPreference(JSON.parse(raw) as unknown);
  } catch {
    return initialInspectorPreference();
  }
}

export function writeInspectorPreference(
  userId: string | null,
  preference: InspectorPreference,
  storage: InspectorPreferenceStorage | null = defaultInspectorStorage(),
): void {
  if (userId === null || userId === "" || storage === null) {
    return;
  }
  try {
    storage.setItem(
      inspectorPreferenceKey(userId),
      JSON.stringify(parseInspectorPreference(preference)),
    );
  } catch {
    // Display preferences are best-effort only; private storage failures fall
    // back to the in-memory state for this visit.
  }
}

/** Dock only when at least 560 CSS px of drawing width remains after the dock. */
export function inspectorCanDock(containerWidthPx: number): boolean {
  return (
    Number.isFinite(containerWidthPx) &&
    containerWidthPx - inspectorDockWidthPx - inspectorDockGapPx >=
      inspectorMinCanvasWidthPx
  );
}

export function inspectorSurfaceFor(input: {
  canDock: boolean;
  desktopVisible: boolean;
  sheetOpen: boolean;
}): InspectorSurface {
  if (input.canDock) {
    return input.desktopVisible ? "dock" : "closed";
  }
  // Narrow sheets never inherit the remembered desktop visibility preference;
  // only an explicit open for this visit shows them.
  return input.sheetOpen ? "sheet" : "closed";
}

/** Only an explicit dismissal or toggle moves focus back to the trigger. */
export function shouldRestoreInspectorTriggerFocus(
  reason: InspectorCloseReason,
): boolean {
  return (
    reason === "escape" ||
    reason === "hide" ||
    reason === "close-button" ||
    reason === "toggle"
  );
}

/**
 * Escape belongs to the dock only while focus is inside its panel/trigger and
 * no preview, other dialog or already-handled control sits above it.
 */
export function resolveInspectorDockEscape(input: {
  focusWithinInspector: boolean;
  higherPriorityOverlayOpen: boolean;
  defaultPrevented: boolean;
}): boolean {
  return (
    !input.defaultPrevented &&
    input.focusWithinInspector &&
    !input.higherPriorityOverlayOpen
  );
}

/**
 * Opening the inspector focuses the panel selector; F2 explicitly asks for
 * Properties and focuses its label (or heading when editing is unavailable).
 */
export function inspectorOpenFocusTarget(input: {
  viaPropertiesShortcut: boolean;
  editingAvailable: boolean;
}): InspectorPreferenceFocusTarget {
  if (!input.viaPropertiesShortcut) {
    return "selector";
  }
  return input.editingAvailable ? "label" : "heading";
}

/**
 * Closing a saved-revision preview returns to its opener heading when that
 * panel is still visible; otherwise it uses the visible panel selector, then
 * the Inspector trigger. It never falls back to the document body.
 */
export function previewCloseFocusTarget(input: {
  openerPanel: InspectorPanel | null;
  activePanel: InspectorPanel;
  surfaceOpen: boolean;
}): InspectorPreviewCloseFocusTarget {
  if (!input.surfaceOpen) {
    return "trigger";
  }
  if (input.openerPanel !== null && input.openerPanel === input.activePanel) {
    return "opener";
  }
  return "selector";
}
