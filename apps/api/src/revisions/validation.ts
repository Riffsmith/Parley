import type {
  ValidationFailure,
  ValidationSuccess,
} from "../auth/validation.ts";

// Mirrors revisionLimits in @parley/shared (kept local because the API runs
// TypeScript sources directly through Node and does not execute workspace
// TypeScript at runtime). A drift guard in revisions-validation.unit.test.ts
// asserts these stay equal to the shared values.
export const REVISION_NAME_MIN_LENGTH = 1;
export const REVISION_NAME_MAX_LENGTH = 120;
export const REVISION_MAX_REVISIONS_PER_DIAGRAM = 200;

export type CreateRevisionInput = {
  name: string;
};

function validateRevisionName(
  value: unknown,
  fieldErrors: Record<string, string>,
): string | null {
  if (
    typeof value !== "string" ||
    value.trim().length < REVISION_NAME_MIN_LENGTH
  ) {
    fieldErrors.name = "Enter a revision name.";
    return null;
  }
  const name = value.trim();
  if (name.length > REVISION_NAME_MAX_LENGTH) {
    fieldErrors.name = `Revision names must be at most ${REVISION_NAME_MAX_LENGTH} characters.`;
    return null;
  }
  return name;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates a create-revision request body ({name} and nothing else). The
 * client supplies only the revision label: the captured document, its version,
 * the author identity and the timestamp are all server-derived inside the
 * diagram write boundary.
 */
export function validateCreateRevisionInput(
  body: unknown,
): ValidationSuccess<CreateRevisionInput> | ValidationFailure {
  // Null-prototype error map: a JSON body can carry an own enumerable
  // "__proto__" key (JSON.parse produces one); this keeps every assignment a
  // plain own-property write, matching the save-route validation.
  const fieldErrors: Record<string, string> = Object.create(null);
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }
  const allowedKeys = ["name"];
  for (const key of Object.keys(body)) {
    if (!allowedKeys.includes(key)) {
      fieldErrors[key] = "This field is not supported.";
    }
  }
  const name = validateRevisionName(body.name, fieldErrors);
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  return { ok: true, value: { name: name as string } };
}
