import { useRef, useState, type FormEvent } from "react";
import { LogIn } from "lucide-react";
import type { LoginRequest } from "@parley/shared";
import type { AuthActionResult } from "../auth/AuthContext.tsx";
import { AuthLayout } from "../components/AuthLayout.tsx";
import { FormAlert } from "../components/FormAlert.tsx";
import { Spinner } from "../components/Spinner.tsx";
import { TextField } from "../components/TextField.tsx";
import { Link } from "../router.tsx";

function validate(email: string, password: string): Record<string, string> {
  const errors: Record<string, string> = {};
  const normalized = email.trim();
  if (!normalized) {
    errors.email = "Enter your email address.";
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    errors.email = "Enter a valid email address.";
  }
  if (!password) {
    errors.password = "Enter your password.";
  }
  return errors;
}

export function LoginPage({
  onLogin,
  sessionError,
}: {
  onLogin: (input: LoginRequest) => Promise<AuthActionResult>;
  sessionError: string | null;
}) {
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
    const localErrors = validate(email, password);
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
      const result = await onLogin({ email: email.trim(), password });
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

  const alertMessage = formError ?? sessionError;

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Continue your technical review."
      footer={
        <>
          New to Parley?{" "}
          <Link to="/register" className="parley-link">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {alertMessage ? <FormAlert message={alertMessage} /> : null}

        <TextField
          id="login-email"
          name="email"
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          error={fieldErrors.email}
          autoComplete="email"
          inputMode="email"
          autoFocus
          disabled={submitting}
          placeholder="you@example.com"
        />

        <TextField
          id="login-password"
          name="password"
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          error={fieldErrors.password}
          autoComplete="current-password"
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
              <LogIn className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Log in</span>
          </button>
        </div>
      </form>
    </AuthLayout>
  );
}
