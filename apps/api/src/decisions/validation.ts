import type {
  ValidationFailure,
  ValidationSuccess,
} from "../auth/validation.ts";
import { isUuid } from "../workspaces/validation.ts";

// Mirrors decisionLimits in @parley/shared (kept local because the API runs
// TypeScript sources directly through Node and does not execute workspace
// TypeScript at runtime). A drift guard in decisions-validation.unit.test.ts
// asserts these stay equal to the shared values.
export const DECISION_TITLE_MIN_LENGTH = 1;
export const DECISION_TITLE_MAX_LENGTH = 120;
export const DECISION_EXPLANATION_MIN_LENGTH = 1;
export const DECISION_EXPLANATION_MAX_LENGTH = 2000;
export const DECISION_MAX_DECISIONS_PER_DIAGRAM = 200;

export type CreateDecisionInput = {
  title: string;
  explanation: string;
  revisionId: string | null;
};

function validateDecisionTitle(
  value: unknown,
  fieldErrors: Record<string, string>,
): string | null {
  if (
    typeof value !== "string" ||
    value.trim().length < DECISION_TITLE_MIN_LENGTH
  ) {
    fieldErrors.title = "Enter a decision title.";
    return null;
  }
  const title = value.trim();
  if (title.length > DECISION_TITLE_MAX_LENGTH) {
    fieldErrors.title = `Decision titles must be at most ${DECISION_TITLE_MAX_LENGTH} characters.`;
    return null;
  }
  return title;
}

function validateDecisionExplanation(
  value: unknown,
  fieldErrors: Record<string, string>,
): string | null {
  if (
    typeof value !== "string" ||
    value.trim().length < DECISION_EXPLANATION_MIN_LENGTH
  ) {
    fieldErrors.explanation = "Enter an explanation.";
    return null;
  }
  const explanation = value.trim();
  if (explanation.length > DECISION_EXPLANATION_MAX_LENGTH) {
    fieldErrors.explanation = `Explanations must be at most ${DECISION_EXPLANATION_MAX_LENGTH} characters.`;
    return null;
  }
  return explanation;
}

/**
 * Normalizes the optional revision link. Omitted or explicit null means "no
 * link"; any other value must be a UUID string checked exactly as supplied
 * (never trimmed). Malformed ids and revisions belonging to another diagram
 * produce the same message, so existence is never disclosed. Whether the id
 * exists in this diagram is a separate service check under the diagram write
 * lock.
 */
function validateDecisionRevisionId(
  value: unknown,
  fieldErrors: Record<string, string>,
): string | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string" || !isUuid(value)) {
    fieldErrors.revisionId = "Select a revision from this diagram.";
    return undefined;
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates a create-decision request body ({title, explanation, revisionId?}
 * and nothing else). The author identity and timestamp are server-derived
 * inside the diagram write boundary; the client never supplies them.
 */
export function validateCreateDecisionInput(
  body: unknown,
): ValidationSuccess<CreateDecisionInput> | ValidationFailure {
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
  const allowedKeys = ["title", "explanation", "revisionId"];
  for (const key of Object.keys(body)) {
    if (!allowedKeys.includes(key)) {
      fieldErrors[key] = "This field is not supported.";
    }
  }
  const title = validateDecisionTitle(body.title, fieldErrors);
  const explanation = validateDecisionExplanation(
    body.explanation,
    fieldErrors,
  );
  const revisionId = validateDecisionRevisionId(body.revisionId, fieldErrors);
  if (Object.keys(fieldErrors).length > 0 || revisionId === undefined) {
    return { ok: false, fieldErrors };
  }
  return {
    ok: true,
    value: {
      title: title as string,
      explanation: explanation as string,
      revisionId,
    },
  };
}
