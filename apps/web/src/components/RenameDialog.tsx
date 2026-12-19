import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type SyntheticEvent,
} from "react";
import type { ApiResult } from "../api/client.ts";
import { FormAlert } from "./FormAlert.tsx";
import { Spinner } from "./Spinner.tsx";
import { TextField } from "./TextField.tsx";
import { dialogFocusTarget } from "./dialogFocus.ts";

type DialogCloseReason = "dismiss" | "success" | null;

type NameValidation =
  { ok: true; value: string } | { ok: false; error: string };

/**
 * Shared native rename dialog, modeled on CreateWorkspaceDialog: the current
 * name is prefilled, Enter saves, Escape/Cancel dismiss, duplicate submits are
 * blocked, failed input stays in the field, and focus returns to the opener.
 */
export function RenameDialog<T>({
  triggerLabel,
  triggerClassName,
  title,
  description,
  fieldLabel,
  inputName,
  maxLength,
  placeholder,
  submitLabel,
  currentName,
  validate,
  onSubmit,
  onRenamed,
  fallbackFocusRef,
}: {
  triggerLabel: string;
  triggerClassName: string;
  title: string;
  description: string;
  fieldLabel: string;
  inputName: string;
  maxLength: number;
  placeholder: string;
  submitLabel: string;
  currentName: string;
  validate: (name: string) => NameValidation;
  onSubmit: (name: string) => Promise<ApiResult<T>>;
  onRenamed: (data: T) => void;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  const id = useId();
  const inputId = `rename-name-${id}`;
  const titleId = `rename-title-${id}`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);
  const closeReasonRef = useRef<DialogCloseReason>(null);
  const pendingRef = useRef(false);
  const activeRef = useRef(false);
  const [name, setName] = useState(currentName);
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
    setName(currentName);
    setFieldErrors({});
    setFormError(null);

    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    dialog.showModal();
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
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

    const validation = validate(name);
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
      const result = await onSubmit(validation.value);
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
      onRenamed(result.data);
    } finally {
      pendingRef.current = false;
      if (activeRef.current) {
        setSubmitting(false);
      }
    }
  }

  return (
    <>
      <button type="button" onClick={openDialog} className={triggerClassName}>
        {triggerLabel}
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
              {title}
            </h2>
            <p className="mt-1 text-body text-text-secondary">{description}</p>
          </div>

          {formError ? <FormAlert message={formError} /> : null}

          <TextField
            id={inputId}
            name={inputName}
            label={fieldLabel}
            type="text"
            value={name}
            onChange={setName}
            error={fieldErrors.name}
            helper={`Up to ${maxLength} characters.`}
            inputRef={inputRef}
            disabled={submitting}
            placeholder={placeholder}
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
              <span>{submitLabel}</span>
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
