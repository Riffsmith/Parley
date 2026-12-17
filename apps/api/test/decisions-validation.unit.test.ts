import { describe, expect, test } from "vitest";
import { decisionLimits } from "@parley/shared";
import {
  DECISION_EXPLANATION_MAX_LENGTH,
  DECISION_EXPLANATION_MIN_LENGTH,
  DECISION_MAX_DECISIONS_PER_DIAGRAM,
  DECISION_TITLE_MAX_LENGTH,
  DECISION_TITLE_MIN_LENGTH,
  validateCreateDecisionInput,
} from "../src/decisions/validation.ts";

// A syntactically valid UUID; the validator checks the shape only, never
// existence (that is a service check under the diagram write lock).
const REVISION_ID = "3f1a2b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b";

describe("decision limit drift guard", () => {
  test("mirrors the shared decisionLimits exactly", () => {
    expect(DECISION_TITLE_MIN_LENGTH).toBe(decisionLimits.titleMinLength);
    expect(DECISION_TITLE_MAX_LENGTH).toBe(decisionLimits.titleMaxLength);
    expect(DECISION_EXPLANATION_MIN_LENGTH).toBe(
      decisionLimits.explanationMinLength,
    );
    expect(DECISION_EXPLANATION_MAX_LENGTH).toBe(
      decisionLimits.explanationMaxLength,
    );
    expect(DECISION_MAX_DECISIONS_PER_DIAGRAM).toBe(
      decisionLimits.maxDecisionsPerDiagram,
    );
  });
});

describe("validateCreateDecisionInput", () => {
  const valid = {
    title: "Adopt the edge router",
    explanation: "Redundancy first.",
  };

  test("accepts a valid request and trims title and explanation", () => {
    expect(
      validateCreateDecisionInput({
        title: "  Adopt the edge router  ",
        explanation: "  Redundancy first.  ",
      }),
    ).toEqual({
      ok: true,
      value: {
        title: "Adopt the edge router",
        explanation: "Redundancy first.",
        revisionId: null,
      },
    });
  });

  test("treats an omitted or explicit null revisionId as no link", () => {
    expect(validateCreateDecisionInput(valid)).toEqual({
      ok: true,
      value: { ...valid, revisionId: null },
    });
    expect(validateCreateDecisionInput({ ...valid, revisionId: null })).toEqual(
      {
        ok: true,
        value: { ...valid, revisionId: null },
      },
    );
  });

  test("passes a valid revision id through exactly", () => {
    expect(
      validateCreateDecisionInput({ ...valid, revisionId: REVISION_ID }),
    ).toEqual({
      ok: true,
      value: { ...valid, revisionId: REVISION_ID },
    });
  });

  test("rejects malformed revision ids checked exactly as supplied", () => {
    // The id is never trimmed: a padded valid UUID is malformed here, matching
    // the exact-check rule documented on the validator.
    for (const revisionId of ["not-a-uuid", "", "   ", ` ${REVISION_ID} `]) {
      expect(
        validateCreateDecisionInput({ ...valid, revisionId }),
      ).toMatchObject({
        ok: false,
        fieldErrors: { revisionId: "Select a revision from this diagram." },
      });
    }
  });

  test("rejects non-string revision ids", () => {
    for (const revisionId of [7, true, {}, []]) {
      expect(
        validateCreateDecisionInput({ ...valid, revisionId }),
      ).toMatchObject({
        ok: false,
        fieldErrors: { revisionId: "Select a revision from this diagram." },
      });
    }
  });

  test("rejects non-object bodies", () => {
    for (const body of [null, undefined, "decision", [], 42]) {
      expect(validateCreateDecisionInput(body)).toEqual({
        ok: false,
        fieldErrors: { form: "Request body must be a JSON object." },
      });
    }
  });

  test("rejects unsupported keys and the __proto__ root key", () => {
    // The client may never supply the author, the timestamp, a diagram scope
    // or a snapshot: only {title, explanation, revisionId?} exists.
    for (const key of [
      "author",
      "createdBy",
      "createdAt",
      "document",
      "diagramId",
    ]) {
      expect(
        validateCreateDecisionInput({ ...valid, [key]: "x" }),
      ).toMatchObject({
        ok: false,
        fieldErrors: { [key]: "This field is not supported." },
      });
    }
    const injected: Record<string, unknown> = JSON.parse(
      '{"title":"t","explanation":"e","__proto__":"x"}',
    );
    const protoParsed = validateCreateDecisionInput(injected);
    expect(protoParsed).toMatchObject({ ok: false });
    expect(
      (protoParsed as { fieldErrors: Record<string, string> }).fieldErrors[
        "__proto__"
      ],
    ).toBe("This field is not supported.");
  });

  test("rejects empty, whitespace-only, missing and non-string titles", () => {
    expect(validateCreateDecisionInput({ ...valid, title: "" })).toMatchObject({
      ok: false,
      fieldErrors: { title: "Enter a decision title." },
    });
    expect(
      validateCreateDecisionInput({ ...valid, title: "   \n\t" }),
    ).toMatchObject({
      ok: false,
      fieldErrors: { title: "Enter a decision title." },
    });
    expect(
      validateCreateDecisionInput({ explanation: valid.explanation }),
    ).toMatchObject({
      ok: false,
      fieldErrors: { title: "Enter a decision title." },
    });
    for (const title of [7, null, true]) {
      expect(validateCreateDecisionInput({ ...valid, title })).toMatchObject({
        ok: false,
        fieldErrors: { title: "Enter a decision title." },
      });
    }
  });

  test("rejects oversized titles and measures the limit after trimming", () => {
    const oversized = "x".repeat(decisionLimits.titleMaxLength + 1);
    expect(
      validateCreateDecisionInput({ ...valid, title: oversized }),
    ).toMatchObject({
      ok: false,
      fieldErrors: {
        title: `Decision titles must be at most ${decisionLimits.titleMaxLength} characters.`,
      },
    });
    // The limit is measured after trimming.
    const padded = `  ${"x".repeat(decisionLimits.titleMaxLength)}  `;
    expect(
      validateCreateDecisionInput({ ...valid, title: padded }),
    ).toMatchObject({ ok: true });
  });

  test("rejects empty, whitespace-only, missing and non-string explanations", () => {
    expect(
      validateCreateDecisionInput({ ...valid, explanation: "" }),
    ).toMatchObject({
      ok: false,
      fieldErrors: { explanation: "Enter an explanation." },
    });
    expect(
      validateCreateDecisionInput({ ...valid, explanation: "   \n\t" }),
    ).toMatchObject({
      ok: false,
      fieldErrors: { explanation: "Enter an explanation." },
    });
    expect(validateCreateDecisionInput({ title: valid.title })).toMatchObject({
      ok: false,
      fieldErrors: { explanation: "Enter an explanation." },
    });
    for (const explanation of [5, null, true]) {
      expect(
        validateCreateDecisionInput({ ...valid, explanation }),
      ).toMatchObject({
        ok: false,
        fieldErrors: { explanation: "Enter an explanation." },
      });
    }
  });

  test("rejects oversized explanations and measures the limit after trimming", () => {
    const oversized = "x".repeat(decisionLimits.explanationMaxLength + 1);
    expect(
      validateCreateDecisionInput({ ...valid, explanation: oversized }),
    ).toMatchObject({
      ok: false,
      fieldErrors: {
        explanation: `Explanations must be at most ${decisionLimits.explanationMaxLength} characters.`,
      },
    });
    // The limit is measured after trimming.
    const padded = `  ${"x".repeat(decisionLimits.explanationMaxLength)}  `;
    expect(
      validateCreateDecisionInput({ ...valid, explanation: padded }),
    ).toMatchObject({ ok: true });
  });

  test("collects several field errors at once", () => {
    const parsed = validateCreateDecisionInput({
      title: "",
      explanation: "",
      revisionId: "nope",
      extra: 1,
    });
    expect(parsed).toMatchObject({ ok: false });
    const fieldErrors = (parsed as { fieldErrors: Record<string, string> })
      .fieldErrors;
    expect(Object.keys(fieldErrors).sort()).toEqual([
      "explanation",
      "extra",
      "revisionId",
      "title",
    ]);
  });
});
