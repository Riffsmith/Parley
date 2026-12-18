import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { PanelLeft, X } from "lucide-react";
import type { WorkspaceSummary } from "@parley/shared";
import { CreateWorkspaceDialog } from "./CreateWorkspaceDialog.tsx";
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
  type EditorNavigationCloseReason,
} from "./navigation.ts";
import { WorkspaceNavigationList } from "./WorkspaceNavigationList.tsx";

// Keep in sync with Tailwind's default `lg` breakpoint (`64rem`).
const DESKTOP_QUERY = "(min-width: 64rem)";

function useDesktopNavigationSurface(): boolean {
  const [desktop, setDesktop] = useState(() =>
    typeof window === "undefined"
      ? true
      : window.matchMedia(DESKTOP_QUERY).matches,
  );

  useEffect(() => {
    const media = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setDesktop(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return desktop;
}

/**
 * Editor-only workspace navigation. The trigger is stable in the document
 * header; the surface is a fixed overlay on desktop and a native modal sheet
 * on narrow widths. It never wraps the live canvas, so opening or closing it
 * cannot remount the React Flow instance or change its viewport.
 */
export function EditorWorkspaceNavigation({
  currentWorkspaceId,
  overlayHostRef,
  previewOpen = false,
  sheetBlocked = false,
  pickerOpen = false,
  onNavigate,
}: {
  currentWorkspaceId: string;
  overlayHostRef: RefObject<HTMLDivElement | null>;
  previewOpen?: boolean;
  sheetBlocked?: boolean;
  pickerOpen?: boolean;
  onNavigate: (pathname: string) => void;
}) {
  const desktop = useDesktopNavigationSurface();
  const surface = editorNavigationSurface(desktop);
  const [open, setOpen] = useState(initialEditorNavigationOpen);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const restoreFocusRef = useRef(false);
  const suppressCanvasClickRef = useRef(false);
  const panelId = useId();

  const closeNavigation = useCallback((reason: EditorNavigationCloseReason) => {
    restoreFocusRef.current = shouldRestoreWorkspaceTriggerFocus(reason);
    const dialog = sheetRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    setOpen(false);
  }, []);

  // A saved-revision preview owns the canvas; dismiss navigation quietly so it
  // never covers the preview and keeps the preview's Escape behavior first.
  useEffect(() => {
    if (previewOpen && open) {
      closeNavigation("preview-open");
    }
  }, [closeNavigation, open, previewOpen]);

  // Opening Add element from the keyboard also dismisses the desktop overlay.
  useEffect(() => {
    if (pickerOpen && open && surface === "overlay") {
      closeNavigation("outside");
    }
  }, [closeNavigation, open, pickerOpen, surface]);

  // Never stack the navigation sheet with the inspector sheet: the inspector
  // wins a simultaneous breakpoint request and closes navigation quietly.
  useEffect(() => {
    if (sheetBlocked && open && surface === "sheet") {
      closeNavigation("inspector-sheet");
    }
  }, [closeNavigation, open, sheetBlocked, surface]);

  // Native modal on narrow widths: the browser supplies the inert background
  // and focus containment. Desktop uses the fixed, non-modal overlay below.
  useEffect(() => {
    const dialog = sheetRef.current;
    if (!dialog) {
      return;
    }
    if (open && surface === "sheet" && !sheetBlocked) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, sheetBlocked, surface]);

  // Move focus to the current workspace link, or All workspaces when the
  // current workspace is not in the served list.
  useEffect(() => {
    if (!open) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const surfaceElement =
        surface === "overlay" ? panelRef.current : sheetRef.current;
      if (!surfaceElement) {
        return;
      }
      const current =
        surfaceElement.querySelector<HTMLAnchorElement>(
          'a[aria-current="page"]',
        ) ?? null;
      const all =
        surfaceElement.querySelector<HTMLAnchorElement>(
          'a[href="/workspaces"]',
        ) ?? null;
      const target =
        workspaceNavigationFocusTarget(current !== null) === "current"
          ? current
          : all;
      target?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, surface]);

  useEffect(() => {
    if (open) {
      return;
    }
    if (!restoreFocusRef.current) {
      return;
    }
    restoreFocusRef.current = false;
    triggerRef.current?.focus();
  }, [open]);

  // Desktop outside dismissal closes without moving focus to the trigger.
  // A pointerdown on the graph is swallowed before React Flow sees it, so a
  // dismissing click cannot select, drag or otherwise change the drawing.
  useEffect(() => {
    if (!open || surface !== "overlay") {
      return;
    }
    function onPointerDown(event: PointerEvent): void {
      // A nested native modal dialog owns its own outside pointer handling.
      // The non-modal inspector dock does not block outside dismissal.
      const modalOpen = Array.from(
        document.querySelectorAll("dialog[open]"),
      ).some((dialog) => dialog.matches(":modal"));
      if (modalOpen) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      suppressCanvasClickRef.current = false;
      const resolution = resolveEditorNavigationOutsidePointer({
        insidePanel: panelRef.current?.contains(target) ?? false,
        insideTrigger: triggerRef.current?.contains(target) ?? false,
        insideCanvas: target.closest("[data-parley-canvas]") !== null,
      });
      if (!resolution.close) {
        return;
      }
      if (resolution.blockCanvasGesture) {
        event.preventDefault();
        event.stopPropagation();
        suppressCanvasClickRef.current = true;
      }
      closeNavigation("outside");
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [closeNavigation, open, surface]);

  // A dismissing pointerdown on the canvas is followed by a compatibility
  // click. Suppress that one click even though the overlay has already closed,
  // so it cannot clear selection or trigger any other graph interaction.
  useEffect(() => {
    function clearSuppressedClick(): void {
      suppressCanvasClickRef.current = false;
    }
    function onClick(event: MouseEvent): void {
      if (!suppressCanvasClickRef.current) {
        return;
      }
      suppressCanvasClickRef.current = false;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("[data-parley-canvas]") !== null
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    document.addEventListener("pointerdown", clearSuppressedClick, true);
    document.addEventListener("pointercancel", clearSuppressedClick, true);
    document.addEventListener("keydown", clearSuppressedClick, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", clearSuppressedClick, true);
      document.removeEventListener("pointercancel", clearSuppressedClick, true);
      document.removeEventListener("keydown", clearSuppressedClick, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  // The modal sheet gets Escape from the native dialog. The desktop overlay
  // handles it only while focus is inside navigation and no preview or dialog
  // is above it, preserving those surfaces' existing Escape behavior.
  useEffect(() => {
    if (!open || surface !== "overlay") {
      return;
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.isComposing) {
        return;
      }
      const active = document.activeElement;
      const focusWithinNavigation =
        (panelRef.current?.contains(active) ?? false) ||
        triggerRef.current === active;
      const anotherModalDialog = Array.from(
        document.querySelectorAll("dialog[open]"),
      ).some(
        (dialog) => dialog !== sheetRef.current && dialog.matches(":modal"),
      );
      const higherPriorityOverlayOpen =
        anotherModalDialog ||
        document.getElementById("revision-preview-heading") !== null;
      if (
        !resolveEditorNavigationEscape({
          focusWithinNavigation,
          higherPriorityOverlayOpen,
        })
      ) {
        return;
      }
      event.preventDefault();
      closeNavigation("escape");
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [closeNavigation, open, surface]);

  function handleCreatedWorkspace(workspace: WorkspaceSummary): void {
    onNavigate(`/workspaces/${workspace.id}`);
  }

  const overlay =
    open && surface === "overlay" ? (
      <div
        ref={panelRef}
        id={panelId}
        role="dialog"
        aria-label={workspaceNavigationPanelLabel}
        className="pointer-events-auto flex h-full w-full flex-col border-r border-border-subtle bg-surface-panel shadow-floating"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-4 py-4">
          <div className="min-w-0">
            <p className="text-body font-semibold text-text-primary">
              {workspaceNavigationTriggerLabel}
            </p>
            <p className="mt-0.5 text-helper text-text-secondary">
              Technical review spaces
            </p>
          </div>
          <button
            type="button"
            onClick={() => closeNavigation("close-button")}
            aria-label={workspaceNavigationCloseLabel}
            className="parley-button parley-button--secondary parley-button--auto shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
          <WorkspaceNavigationList
            variant="overlay"
            currentWorkspaceId={currentWorkspaceId}
          />
        </div>
        <div className="border-t border-border-subtle p-4">
          <CreateWorkspaceDialog
            variant="secondary"
            onCreated={handleCreatedWorkspace}
          />
        </div>
      </div>
    ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((current) => toggleEditorNavigation(current))}
        className="parley-button parley-button--secondary parley-button--auto h-9"
      >
        <PanelLeft className="h-4 w-4" aria-hidden="true" />
        <span>{workspaceNavigationTriggerLabel}</span>
      </button>

      {/* The host is an always-mounted sibling of the canvas in the editor, so
          it is attached before the trigger can be opened. */}
      {overlay && overlayHostRef.current
        ? createPortal(overlay, overlayHostRef.current)
        : null}

      {open && surface === "sheet" && !sheetBlocked ? (
        <dialog
          ref={sheetRef}
          id={panelId}
          aria-labelledby={`${panelId}-title`}
          onCancel={(event) => {
            event.preventDefault();
            closeNavigation("escape");
          }}
          onClose={() => {
            if (open) {
              setOpen(false);
            }
          }}
          className="parley-dialog fixed inset-y-0 left-0 m-0 flex h-full max-h-none w-[min(20rem,calc(100%_-_48px))] flex-col overflow-hidden rounded-none border-y-0 border-l-0 p-4"
        >
          <div className="flex items-start justify-between gap-3 border-b border-border-subtle pb-4">
            <div className="min-w-0">
              <h2
                id={`${panelId}-title`}
                className="text-section text-text-primary"
              >
                {workspaceNavigationTriggerLabel}
              </h2>
              <p className="mt-0.5 text-helper text-text-secondary">
                Technical review spaces
              </p>
            </div>
            <button
              type="button"
              onClick={() => closeNavigation("close-button")}
              aria-label={workspaceNavigationCloseLabel}
              className="parley-button parley-button--secondary parley-button--auto shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Close</span>
            </button>
          </div>
          <div className="mt-4 flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto p-1">
              <WorkspaceNavigationList
                variant="overlay"
                currentWorkspaceId={currentWorkspaceId}
              />
            </div>
            <div className="mt-4 border-t border-border-subtle pt-4">
              <CreateWorkspaceDialog
                variant="secondary"
                onCreated={handleCreatedWorkspace}
              />
            </div>
          </div>
        </dialog>
      ) : null}
    </>
  );
}
