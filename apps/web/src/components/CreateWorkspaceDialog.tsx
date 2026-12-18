import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type SyntheticEvent,
} from "react";
import { Plus } from "lucide-react";
import { workspaceLimits, type WorkspaceSummary } from "@parley/shared";
import { FormAlert } from "./FormAlert.tsx";
import { Spinner } from "./Spinner.tsx";
import { TextField } from "./TextField.tsx";
import { dialogFocusTarget } from "./dialogFocus.ts";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";
import { validateWorkspaceName } from "../workspaces/validation.ts";

type DialogCloseReason = "dismiss" | "success" | null;

export function CreateWorkspaceDialog({
  variant = "primary",
  onCreated,
  fallbackFocusRef,
}: {
  variant?: "primary" | "secondary";
  onCreated: (workspace: WorkspaceSummary) => void;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  const { createWorkspace } = useWorkspaces();
  const id = useId();
  const inputId = `create-workspace-name-${id}`;
  const titleId = `create-workspace-title-${id}`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);
  const closeReasonRef = useRef<DialogCloseReason>(null);
  const pendingRef = useRef(false);
  const activeRef = useRef(false);
  const [name, setName] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  function openDialog(event: MouseEvent<HTMLButtonElement>) {
    returnFocusRef.current = event.currentTarget;
    closeReasonRef.current = null;
    setName("");
    setFieldErrors({});
    setFormError(null);

    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    dialog.showModal();
    window.requestAnimationFrame(() => inputRef.current?.focus());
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
    setName("");
    setFieldErrors({});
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
    closeReasonRef.current = "dismiss";
    dialogRef.current?.close();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) {
      return;
    }

    const validation = validateWorkspaceName(name);
    if (!validation.ok) {
      setFieldErrors({ name: validation.error });
      setFormError("Check the highlighted field.");
      inputRef.current?.focus();
      return;
    }

    pendingRef.current = true;
    setSubmitting(true);
    setFieldErrors({});
    setFormError(null);

    try {
      const result = await createWorkspace(validation.value);
      if (!activeRef.current) {
        return;
      }
      if (!result.ok) {
        const serverFieldErrors = result.error.fieldErrors ?? {};
        const nameError = serverFieldErrors.name;
        const formFieldError = serverFieldErrors.form;
        setFieldErrors(nameError ? { name: nameError } : {});
        setFormError(
          formFieldError ??
            (nameError ? "Check the highlighted field." : result.error.message),
        );
        return;
      }

      closeReasonRef.current = "success";
      dialogRef.current?.close();
      onCreated(result.data);
    } finally {
      pendingRef.current = false;
      if (activeRef.current) {
        setSubmitting(false);
      }
    }
  }

  const triggerClass =
    variant === "primary"
      ? "parley-button parley-button--primary parley-button--auto"
      : "parley-button parley-button--secondary parley-button--auto w-full";

  return (
    <>
      <button type="button" onClick={openDialog} className={triggerClass}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        <span>New workspace</span>
      </button>

      <dialog
        ref={dialogRef}
        className="parley-dialog"
        aria-labelledby={titleId}
        onCancel={handleCancel}
        onClose={handleClose}
      >
        <form onSubmit={handleSubmit} noValidate>
          <div className="mb-5">
            <h2 id={titleId} className="text-section text-text-primary">
              Create workspace
            </h2>
            <p className="mt-1 text-body text-text-secondary">
              Give this review a clear, specific name.
            </p>
          </div>

          {formError ? <FormAlert message={formError} /> : null}

          <TextField
            id={inputId}
            name="name"
            label="Workspace name"
            type="text"
            value={name}
            onChange={setName}
            error={fieldErrors.name}
            helper={`Up to ${workspaceLimits.nameMaxLength} characters.`}
            inputRef={inputRef}
            disabled={submitting}
            placeholder="Network review"
          />

          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeDialog}
              disabled={submitting}
              className="parley-button parley-button--secondary parley-button--auto"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="parley-button parley-button--primary parley-button--auto"
            >
              {submitting ? <Spinner /> : null}
              <span>Create workspace</span>
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
