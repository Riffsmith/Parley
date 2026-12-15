import type {
  ValidationFailure,
  ValidationSuccess,
} from "../auth/validation.ts";

// Mirrors diagramLimits in @parley/shared.
export const DIAGRAM_NAME_MAX_LENGTH = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateDiagramNameInput(
  body: unknown,
): ValidationSuccess<{ name: string }> | ValidationFailure {
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }
  if (typeof body.name !== "string" || body.name.trim().length === 0) {
    return { ok: false, fieldErrors: { name: "Enter a diagram name." } };
  }
  const name = body.name.trim();
  if (name.length > DIAGRAM_NAME_MAX_LENGTH) {
    return {
      ok: false,
      fieldErrors: {
        name: `Diagram name must be at most ${DIAGRAM_NAME_MAX_LENGTH} characters.`,
      },
    };
  }
  return { ok: true, value: { name } };
}
