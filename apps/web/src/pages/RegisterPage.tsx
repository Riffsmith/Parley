import { useRef, useState, type FormEvent } from "react";
import { UserPlus } from "lucide-react";
import { authLimits, type RegisterRequest } from "@parley/shared";
import type { AuthActionResult } from "../auth/AuthContext.tsx";
import { AuthLayout } from "../components/AuthLayout.tsx";
import { FormAlert } from "../components/FormAlert.tsx";
import { Spinner } from "../components/Spinner.tsx";
import { TextField } from "../components/TextField.tsx";
import { Link } from "../router.tsx";

function validate(
  displayName: string,
  email: string,
  password: string,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const trimmedName = displayName.trim();
  if (!trimmedName) {
    errors.displayName = "Enter your name.";
  } else if (trimmedName.length > authLimits.displayNameMaxLength) {
    errors.displayName = `Name must be at most ${authLimits.displayNameMaxLength} characters.`;
  }
  const normalizedEmail = email.trim();
  if (!normalizedEmail) {
    errors.email = "Enter your email address.";
  } else if (
    normalizedEmail.length > authLimits.emailMaxLength ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  ) {
    errors.email = "Enter a valid email address.";
  }
  if (!password) {
    errors.password = "Enter a password.";
  } else if (password.length < authLimits.passwordMinLength) {
    errors.password = `Password must be at least ${authLimits.passwordMinLength} characters.`;
  } else if (password.length > authLimits.passwordMaxLength) {
    errors.password = `Password must be at most ${authLimits.passwordMaxLength} characters.`;
  }
  return errors;
}

export function RegisterPage({
  onRegister,
}: {
  onRegister: (input: RegisterRequest) => Promise<AuthActionResult>;
}) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const pendingRef = useRef(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) {
      return;
    }
    const localErrors = validate(displayName, email, password);
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setFormError("Check the highlighted fields.");
      return;
    }
    pendingRef.current = true;
    setSubmitting(true);
    setFieldErrors({});
    setFormError(null);
    try {
      const result = await onRegister({
        displayName: displayName.trim(),
        email: email.trim(),
        password,
      });
      if (!result.ok) {
        setFieldErrors(result.error.fieldErrors ?? {});
        setFormError(
          result.error.fieldErrors
            ? "Check the highlighted fields."
            : result.error.message,
        );
      }
    } finally {
      pendingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Set up access to collaborative network and architecture reviews."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" className="parley-link">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {formError ? <FormAlert message={formError} /> : null}

        <TextField
          id="register-name"
          name="displayName"
          label="Name"
          type="text"
          value={displayName}
          onChange={setDisplayName}
          error={fieldErrors.displayName}
          autoComplete="name"
          autoFocus
          disabled={submitting}
          placeholder="Ada Lovelace"
        />

        <TextField
          id="register-email"
          name="email"
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          error={fieldErrors.email}
          autoComplete="email"
          inputMode="email"
          disabled={submitting}
          placeholder="you@example.com"
        />

        <TextField
          id="register-password"
          name="password"
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          error={fieldErrors.password}
          helper={`Use at least ${authLimits.passwordMinLength} characters.`}
          autoComplete="new-password"
          disabled={submitting}
        />

        <div className="pt-1">
          <button
            type="submit"
            className="parley-button parley-button--primary"
            disabled={submitting}
          >
            {submitting ? (
              <Spinner />
            ) : (
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Create account</span>
          </button>
        </div>
      </form>
    </AuthLayout>
  );
}
