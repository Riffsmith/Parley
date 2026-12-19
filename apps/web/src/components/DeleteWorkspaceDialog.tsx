import {
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type SyntheticEvent,
} from "react";
import type { ApiResult } from "../api/client.ts";
import { FormAlert } from "./FormAlert.tsx";
import { Spinner } from "./Spinner.tsx";
import { dialogFocusTarget } from "./dialogFocus.ts";

/**
 * Owner-only permanent workspace deletion dialog. The trigger opens a native
 * modal dialog with Cancel focused by default. Escape/Cancel dismiss and
 * restore focus to the trigger; duplicate submissions are blocked while the
 * request is pending; a failed request keeps the dialog open and the current
 * workspace unchanged; success closes the dialog and lets the parent remove
 * the workspace and return to the workspace list.
 */
export function DeleteWorkspaceDialog({
  workspaceName,
  onDelete,
  onDeleted,
  fallbackFocusRef,
}: {
  workspaceName: string;
  onDelete: () => Promise<ApiResult<void>>;
  onDeleted: () => void;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  const id = useId();
  const titleId = `delete-workspace-title-${id}`;
  const descriptionId = `delete-workspace-description-${id}`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);
  const pendingRef = useRef(false);
  const activeRef = useRef(false);
  const closeReasonRef = useRef<"dismiss" | "success" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  function openDialog(event: MouseEvent<HTMLButtonElement>) {
    returnFocusRef.current = event.currentTarget;
    closeReasonRef.current = null;
    setFormError(null);
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    dialog.showModal();
    window.requestAnimationFrame(() => cancelRef.current?.focus());
  }

  function handleCancel(event: SyntheticEvent<HTMLDialogElement>) {
    if (pendingRef.current) {
      event.preventDefault();
      return;
    }
    closeReasonRef.current = "dismiss";
  }

  function handleClose() {
    const reason = closeReasonRef.current;
    closeReasonRef.current = null;
    if (!activeRef.current) {
      return;
    }
    setFormError(null);
    if (reason === "dismiss") {
      queueMicrotask(() => {
        dialogFocusTarget(
          returnFocusRef.current,
          fallbackFocusRef?.current ?? null,
        )?.focus();
      });
    }
  }

  function closeDialog() {
    if (pendingRef.current) {
      return;
    }
    closeReasonRef.current = "dismiss";
    dialogRef.current?.close();
  }

  async function handleDelete() {
    if (pendingRef.current) {
      return;
    }
    pendingRef.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await onDelete();
      if (!activeRef.current) {
        return;
      }
      if (!result.ok) {
        setFormError(result.error.message);
        return;
      }
      closeReasonRef.current = "success";
      dialogRef.current?.close();
      onDeleted();
    } finally {
      pendingRef.current = false;
      if (activeRef.current) {
        setSubmitting(false);
      }
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        aria-label={`Delete workspace ${workspaceName}`}
        className="parley-button parley-button--secondary parley-button--auto shrink-0"
      >
        Delete workspace
      </button>

      <dialog
        ref={dialogRef}
        className="parley-dialog"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onCancel={handleCancel}
        onClose={handleClose}
      >
        <h2 id={titleId} className="text-section text-text-primary">
          Delete workspace
        </h2>
        <p id={descriptionId} className="mt-2 text-body text-text-secondary">
          <span className="break-words font-semibold text-text-primary">
            {workspaceName}
          </span>{" "}
          will be permanently deleted. All its diagrams and review history
          (discussions, revisions and decision notes) will be removed and cannot
          be recovered.
        </p>

        {formError ? (
          <div className="mt-4">
            <FormAlert message={formError} />
          </div>
        ) : null}

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            ref={cancelRef}
            type="button"
            onClick={closeDialog}
            disabled={submitting}
            className="parley-button parley-button--secondary parley-button--auto"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDelete}
            disabled={submitting}
            className="parley-button parley-button--danger parley-button--auto"
          >
            {submitting ? <Spinner /> : null}
            <span>Delete workspace</span>
          </button>
        </div>
      </dialog>
    </>
  );
}
