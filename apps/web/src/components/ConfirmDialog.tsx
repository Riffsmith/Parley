import { useEffect, useId, useRef } from "react";
import { dialogFocusTarget } from "./dialogFocus.ts";

/**
 * Small controlled confirmation dialog built on the native dialog element, so
 * focus containment, Escape and the backdrop follow the same conventions as
 * the existing create dialogs.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  fallbackFocusRef,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  const id = useId();
  const titleId = `confirm-title-${id}`;
  const descriptionId = `confirm-description-${id}`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      dialog.showModal();
      window.requestAnimationFrame(() => confirmRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
      dialogFocusTarget(
        returnFocusRef.current,
        fallbackFocusRef?.current ?? null,
      )?.focus();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="parley-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id={titleId} className="text-section text-text-primary">
        {title}
      </h2>
      <p id={descriptionId} className="mt-2 text-body text-text-secondary">
        {description}
      </p>
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="parley-button parley-button--secondary parley-button--auto"
        >
          {cancelLabel}
        </button>
        <button
          ref={confirmRef}
          type="button"
          onClick={onConfirm}
          className="parley-button parley-button--danger parley-button--auto"
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
