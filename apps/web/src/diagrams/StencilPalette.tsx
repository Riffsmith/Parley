import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { Plus } from "lucide-react";
import {
  isRepeatedPaletteActivation,
  paletteFocusTarget,
  paletteGroups,
  paletteOutsidePointer,
  type StencilKey,
} from "./palette.ts";
import { stencils, type Stencil } from "./stencils.ts";

export function StencilPalette({
  open,
  blocked,
  onOpenChange,
  disabledReason,
  placementError,
  onPointerDown,
  onReturn,
  onAdd,
}: {
  open: boolean;
  blocked: boolean;
  onOpenChange: (open: boolean) => void;
  disabledReason: string | null;
  placementError: boolean;
  onPointerDown: () => void;
  onReturn: () => void;
  onAdd: (stencil: Stencil, picker: DOMRectReadOnly) => boolean;
}) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastUsedRef = useRef<StencilKey | null>(null);
  const suppressCanvasClickRef = useRef(false);

  const disabled = disabledReason !== null;
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const list = listRef.current;
    const key = paletteFocusTarget(lastUsedRef.current, disabled);
    const target = panelRef.current?.querySelector<HTMLButtonElement>(
      `[data-palette-focus="${key}"]`,
    );
    target?.focus({ preventScroll: true });
    if (target && list?.contains(target)) {
      const item = target.getBoundingClientRect();
      const viewport = list.getBoundingClientRect();
      // Reveal the focus ring within the catalogue while keeping the page still.
      list.scrollTop +=
        Math.max(0, item.bottom + 4 - viewport.bottom) +
        Math.min(0, item.top - 4 - viewport.top);
    }
  }, [open, disabled]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function onOutsidePointerDown(event: PointerEvent): void {
      const target = event.target;
      if (!(target instanceof Element) || target.closest("dialog:modal")) {
        return;
      }
      const resolution = paletteOutsidePointer(
        rootRef.current?.contains(target) ?? false,
        target.closest("[data-parley-canvas]") !== null &&
          target.closest("[data-canvas-tools], .react-flow__controls") === null,
      );
      if (resolution === "keep-open") {
        return;
      }
      if (resolution === "block-gesture") {
        event.preventDefault();
        event.stopPropagation();
        suppressCanvasClickRef.current = true;
      }
      onOpenChange(false);
    }
    document.addEventListener("pointerdown", onOutsidePointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    };
  }, [open, onOpenChange]);

  // Keep the compatibility-click guard active after pointerdown closes the picker.
  useEffect(() => {
    function clearSuppression(): void {
      suppressCanvasClickRef.current = false;
    }
    function onClick(event: MouseEvent): void {
      if (!suppressCanvasClickRef.current) {
        return;
      }
      clearSuppression();
      event.preventDefault();
      event.stopPropagation();
    }
    function onTouchStart(event: TouchEvent): void {
      if (suppressCanvasClickRef.current) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    document.addEventListener("touchstart", onTouchStart, {
      capture: true,
      passive: false,
    });
    document.addEventListener("pointerdown", clearSuppression, true);
    document.addEventListener("pointercancel", clearSuppression, true);
    document.addEventListener("keydown", clearSuppression, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("pointerdown", clearSuppression, true);
      document.removeEventListener("pointercancel", clearSuppression, true);
      document.removeEventListener("keydown", clearSuppression, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className="nokey"
      onPointerDown={onPointerDown}
      onBlur={(event) => {
        if (
          open &&
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          onOpenChange(false);
        }
      }}
      onKeyDown={(event) => {
        if (isRepeatedPaletteActivation(event.key, event.repeat)) {
          event.preventDefault();
        }
        if (
          open &&
          event.key === "Escape" &&
          !event.nativeEvent.isComposing &&
          !event.defaultPrevented
        ) {
          event.preventDefault();
          event.stopPropagation();
          onOpenChange(false);
          triggerRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={blocked}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onOpenChange(!open)}
        className="parley-button parley-button--secondary parley-button--auto h-9"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        <span>Add element</span>
      </button>
      <div id={id} hidden={!open}>
        {open ? (
          <div
            ref={panelRef}
            role="group"
            aria-label="Elements"
            className="parley-stencil-picker absolute top-full left-0 z-20 mt-1 flex max-h-[min(12rem,45dvh)] w-[min(17rem,100%)] flex-col overflow-hidden rounded-panel border border-border-subtle bg-surface-panel text-text-primary shadow-floating"
          >
            <div
              ref={listRef}
              className="min-h-0 space-y-2 overflow-y-auto overscroll-contain p-2"
            >
              {paletteGroups.map((group) => (
                <div
                  key={group.id}
                  role="group"
                  aria-labelledby={`${id}-${group.id}`}
                >
                  <p
                    id={`${id}-${group.id}`}
                    className="px-1 text-helper font-semibold text-text-secondary"
                  >
                    {group.name}
                  </p>
                  <div className="mt-0.5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-1">
                    {group.stencilKeys.map((key) => {
                      const stencil = stencils[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          data-palette-focus={key}
                          aria-label={`Add ${stencil.name}`}
                          aria-disabled={disabled}
                          tabIndex={disabled ? -1 : undefined}
                          onClick={(event) => {
                            const panel = panelRef.current;
                            if (
                              !disabled &&
                              panel &&
                              onAdd(stencil, panel.getBoundingClientRect())
                            ) {
                              lastUsedRef.current = key;
                              event.currentTarget.focus({
                                preventScroll: true,
                              });
                            }
                          }}
                          className="flex min-h-8 min-w-0 items-center gap-1.5 rounded-control px-1.5 text-left text-helper font-medium hover:bg-surface-muted aria-disabled:text-text-secondary aria-disabled:hover:bg-transparent"
                        >
                          <stencil.icon
                            className="h-4 w-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 break-words">
                            {stencil.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t border-border-subtle p-2">
              <div
                id={`${id}-status`}
                role="status"
                className="text-helper text-text-secondary"
              >
                {disabledReason ??
                  (placementError
                    ? "Make more room on the canvas or adjust the view, then try again."
                    : null)}
              </div>
              <button
                type="button"
                data-palette-focus="return"
                aria-describedby={disabledReason ? `${id}-status` : undefined}
                onClick={() => {
                  onOpenChange(false);
                  onReturn();
                }}
                className="parley-button parley-button--secondary parley-button--auto"
              >
                Return to canvas
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
