// Runtime validation for authentication inputs. Limits mirror authLimits in
// @parley/shared (kept local because the API runs TypeScript sources directly
// through Node and does not execute workspace TypeScript at runtime).
const EMAIL_MAX_LENGTH = 254;
const DISPLAY_NAME_MIN_LENGTH = 1;
const DISPLAY_NAME_MAX_LENGTH = 80;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ValidationFailure = {
  ok: false;
  fieldErrors: Record<string, string>;
};

export type ValidationSuccess<T> = {
  ok: true;
  value: T;
};

export type RegistrationInput = {
  email: string;
  displayName: string;
  password: string;
};

export type LoginInput = {
  email: string;
  password: string;
};

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Shared email rule for registration, login and member lookup. */
export function isValidEmail(normalizedEmail: string): boolean {
  return (
    normalizedEmail.length > 0 &&
    normalizedEmail.length <= EMAIL_MAX_LENGTH &&
    EMAIL_PATTERN.test(normalizedEmail)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateEmailField(
  raw: unknown,
  fieldErrors: Record<string, string>,
): string {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    fieldErrors.email = "Enter your email address.";
    return "";
  }
  const normalized = normalizeEmail(raw);
  if (!isValidEmail(normalized)) {
    fieldErrors.email = "Enter a valid email address.";
    return "";
  }
  return normalized;
}

export function validateRegistration(
  body: unknown,
): ValidationSuccess<RegistrationInput> | ValidationFailure {
  const fieldErrors: Record<string, string> = {};
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }

  const email = validateEmailField(body.email, fieldErrors);

  let displayName = "";
  if (
    typeof body.displayName !== "string" ||
    body.displayName.trim().length === 0
  ) {
    fieldErrors.displayName = "Enter your name.";
  } else {
    displayName = body.displayName.trim();
    if (
      displayName.length < DISPLAY_NAME_MIN_LENGTH ||
      displayName.length > DISPLAY_NAME_MAX_LENGTH
    ) {
      fieldErrors.displayName = `Name must be at most ${DISPLAY_NAME_MAX_LENGTH} characters.`;
    }
  }

  let password = "";
  if (typeof body.password !== "string" || body.password.length === 0) {
    fieldErrors.password = "Enter a password.";
  } else {
    password = body.password;
    if (password.length < PASSWORD_MIN_LENGTH) {
      fieldErrors.password = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
    } else if (password.length > PASSWORD_MAX_LENGTH) {
      fieldErrors.password = `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  return { ok: true, value: { email, displayName, password } };
}

export function validateLogin(
  body: unknown,
): ValidationSuccess<LoginInput> | ValidationFailure {
  const fieldErrors: Record<string, string> = {};
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }

  const email = validateEmailField(body.email, fieldErrors);

  let password = "";
  if (typeof body.password !== "string" || body.password.length === 0) {
    fieldErrors.password = "Enter your password.";
  } else {
    password = body.password;
    if (password.length > PASSWORD_MAX_LENGTH) {
      fieldErrors.password = `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  return { ok: true, value: { email, password } };
}
