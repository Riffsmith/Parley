import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type SyntheticEvent,
} from "react";
import { UserPlus } from "lucide-react";
import type { WorkspaceMember } from "@parley/shared";
import { FormAlert } from "./FormAlert.tsx";
import { Spinner } from "./Spinner.tsx";
import { TextField } from "./TextField.tsx";
import { dialogFocusTarget } from "./dialogFocus.ts";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";
import { validateMemberEmail } from "../workspaces/validation.ts";

type DialogCloseReason = "dismiss" | "success" | null;

/**
 * Owner-only native modal for adding an existing registered account by email,
 * modeled on CreateWorkspaceDialog conventions. Server codes such as
 * USER_NOT_FOUND, ALREADY_MEMBER, FORBIDDEN and NOT_FOUND arrive as sanitized
 * messages and are shown without discarding the entered email.
 */
export function AddMemberDialog({
  workspaceId,
  onAdded,
  fallbackFocusRef,
}: {
  workspaceId: string;
  onAdded: (member: WorkspaceMember) => void;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  const { addMember } = useWorkspaces();
  const id = useId();
  const inputId = `add-member-email-${id}`;
  const titleId = `add-member-title-${id}`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);
  const closeReasonRef = useRef<DialogCloseReason>(null);
  const pendingRef = useRef(false);
  const activeRef = useRef(false);
  const [email, setEmail] = useState("");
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
    setEmail("");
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
    setEmail("");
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

    const validation = validateMemberEmail(email);
    if (!validation.ok) {
      setFieldErrors({ email: validation.error });
      setFormError("Check the highlighted field.");
      inputRef.current?.focus();
      return;
    }

    pendingRef.current = true;
    setSubmitting(true);
    setFieldErrors({});
    setFormError(null);

    try {
      const result = await addMember(workspaceId, validation.value);
      if (!activeRef.current) {
        return;
      }
      if (!result.ok) {
        const serverFieldErrors = result.error.fieldErrors ?? {};
        const emailError = serverFieldErrors.email;
        const formFieldError = serverFieldErrors.form;
        setFieldErrors(emailError ? { email: emailError } : {});
        setFormError(
          formFieldError ??
            (emailError
              ? "Check the highlighted field."
              : result.error.message),
        );
        return;
      }

      closeReasonRef.current = "success";
      dialogRef.current?.close();
      onAdded(result.data);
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
        className="parley-button parley-button--secondary parley-button--auto"
      >
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        <span>Add member</span>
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
              Add member
            </h2>
            <p className="mt-1 text-body text-text-secondary">
              They need an existing Parley account. No invitation email is sent.
            </p>
          </div>

          {formError ? <FormAlert message={formError} /> : null}

          <TextField
            id={inputId}
            name="email"
            label="Email address"
            type="email"
            value={email}
            onChange={setEmail}
            error={fieldErrors.email}
            autoComplete="off"
            inputMode="email"
            inputRef={inputRef}
            disabled={submitting}
            placeholder="you@example.com"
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
              <span>Add member</span>
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
