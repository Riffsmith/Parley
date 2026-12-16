import type {
  ValidationFailure,
  ValidationSuccess,
} from "../auth/validation.ts";

// Mirrors commentLimits in @parley/shared (kept local because the API runs
// TypeScript sources directly through Node and does not execute workspace
// TypeScript at runtime). A drift guard in comments-validation.unit.test.ts
// asserts these stay equal to the shared values.
export const COMMENT_BODY_MIN_LENGTH = 1;
export const COMMENT_BODY_MAX_LENGTH = 2000;
export const COMMENT_MAX_THREADS_PER_DIAGRAM = 200;
export const COMMENT_MAX_REPLIES_PER_THREAD = 200;
// Anchor ids must match the diagram document's element id rule exactly.
export const COMMENT_ANCHOR_ID_MAX_LENGTH = 128;

const ANCHOR_KINDS: readonly string[] = ["node", "edge"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type CreateCommentThreadInput = {
  anchorKind: "node" | "edge";
  anchorId: string;
  body: string;
};

export type CreateThreadReplyInput = {
  body: string;
};

function validateCommentBody(
  value: unknown,
  fieldErrors: Record<string, string>,
): string | null {
  if (
    typeof value !== "string" ||
    value.trim().length < COMMENT_BODY_MIN_LENGTH
  ) {
    fieldErrors.body = "Enter a message.";
    return null;
  }
  const body = value.trim();
  if (body.length > COMMENT_BODY_MAX_LENGTH) {
    fieldErrors.body = `Messages must be at most ${COMMENT_BODY_MAX_LENGTH} characters.`;
    return null;
  }
  return body;
}

/**
 * Validates a create-thread request body ({anchorKind, anchorId, body} and
 * nothing else). The anchor element's existence in the current graph is a
 * separate service check under the diagram write lock.
 */
export function validateCreateCommentThreadInput(
  body: unknown,
): ValidationSuccess<CreateCommentThreadInput> | ValidationFailure {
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
  const allowedKeys = ["anchorKind", "anchorId", "body"];
  for (const key of Object.keys(body)) {
    if (!allowedKeys.includes(key)) {
      fieldErrors[key] = "This field is not supported.";
    }
  }
  if (
    typeof body.anchorKind !== "string" ||
    !ANCHOR_KINDS.includes(body.anchorKind)
  ) {
    fieldErrors.anchorKind = "Anchor the thread to a node or an edge.";
  }
  if (
    typeof body.anchorId !== "string" ||
    body.anchorId.length === 0 ||
    body.anchorId.length > COMMENT_ANCHOR_ID_MAX_LENGTH
  ) {
    fieldErrors.anchorId = `Enter the element id this thread is anchored to, at most ${COMMENT_ANCHOR_ID_MAX_LENGTH} characters.`;
  }
  const message = validateCommentBody(body.body, fieldErrors);
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  return {
    ok: true,
    value: {
      anchorKind: body.anchorKind as "node" | "edge",
      anchorId: body.anchorId as string,
      body: message as string,
    },
  };
}

/** Validates a reply request body ({body} and nothing else). */
export function validateThreadReplyInput(
  body: unknown,
): ValidationSuccess<CreateThreadReplyInput> | ValidationFailure {
  const fieldErrors: Record<string, string> = Object.create(null);
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }
  for (const key of Object.keys(body)) {
    if (key !== "body") {
      fieldErrors[key] = "This field is not supported.";
    }
  }
  const message = validateCommentBody(body.body, fieldErrors);
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  return { ok: true, value: { body: message as string } };
}
