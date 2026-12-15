import {
  isValidEmail,
  normalizeEmail,
  type ValidationFailure,
  type ValidationSuccess,
} from "../auth/validation.ts";

// Mirrors workspaceLimits in @parley/shared; the API keeps runtime validation
// local because Node runs server TypeScript sources directly.
export const WORKSPACE_NAME_MAX_LENGTH = 120;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function validateWorkspaceNameInput(
  body: unknown,
): ValidationSuccess<{ name: string }> | ValidationFailure {
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }
  if (typeof body.name !== "string" || body.name.trim().length === 0) {
    return { ok: false, fieldErrors: { name: "Enter a workspace name." } };
  }
  const name = body.name.trim();
  if (name.length > WORKSPACE_NAME_MAX_LENGTH) {
    return {
      ok: false,
      fieldErrors: {
        name: `Workspace name must be at most ${WORKSPACE_NAME_MAX_LENGTH} characters.`,
      },
    };
  }
  return { ok: true, value: { name } };
}

export function validateMemberEmailInput(
  body: unknown,
): ValidationSuccess<{ email: string }> | ValidationFailure {
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }
  if (typeof body.email !== "string" || body.email.trim().length === 0) {
    return { ok: false, fieldErrors: { email: "Enter an email address." } };
  }
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return {
      ok: false,
      fieldErrors: { email: "Enter a valid email address." },
    };
  }
  return { ok: true, value: { email } };
}
