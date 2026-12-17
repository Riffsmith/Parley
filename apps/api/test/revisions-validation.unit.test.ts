import { describe, expect, test } from "vitest";
import { revisionLimits } from "@parley/shared";
import {
  REVISION_MAX_REVISIONS_PER_DIAGRAM,
  REVISION_NAME_MAX_LENGTH,
  REVISION_NAME_MIN_LENGTH,
  validateCreateRevisionInput,
} from "../src/revisions/validation.ts";

describe("revision limit drift guard", () => {
  test("mirrors the shared revisionLimits exactly", () => {
    expect(REVISION_NAME_MIN_LENGTH).toBe(revisionLimits.nameMinLength);
    expect(REVISION_NAME_MAX_LENGTH).toBe(revisionLimits.nameMaxLength);
    expect(REVISION_MAX_REVISIONS_PER_DIAGRAM).toBe(
      revisionLimits.maxRevisionsPerDiagram,
    );
  });
});

describe("validateCreateRevisionInput", () => {
  test("accepts a valid name and trims it", () => {
    expect(validateCreateRevisionInput({ name: "  Before rework  " })).toEqual({
      ok: true,
      value: { name: "Before rework" },
    });
  });

  test("rejects non-object bodies", () => {
    for (const body of [null, undefined, "snapshot", [], 42]) {
      expect(validateCreateRevisionInput(body)).toEqual({
        ok: false,
        fieldErrors: { form: "Request body must be a JSON object." },
      });
    }
  });

  test("rejects unsupported keys and the __proto__ root key", () => {
    const parsed = validateCreateRevisionInput({
      name: "Before",
      document: { nodes: [] },
    });
    expect(parsed).toMatchObject({
      ok: false,
      // The client may never supply the captured graph: only {name} exists.
      fieldErrors: { document: "This field is not supported." },
    });
    const injected: Record<string, unknown> = JSON.parse(
      '{"name":"Before","__proto__":"x"}',
    );
    const protoParsed = validateCreateRevisionInput(injected);
    expect(protoParsed).toMatchObject({ ok: false });
    expect(
      (protoParsed as { fieldErrors: Record<string, string> }).fieldErrors[
        "__proto__"
      ],
    ).toBe("This field is not supported.");
  });

  test("rejects empty, whitespace-only and oversized names", () => {
    expect(validateCreateRevisionInput({ name: "" })).toMatchObject({
      ok: false,
      fieldErrors: { name: "Enter a revision name." },
    });
    expect(validateCreateRevisionInput({ name: "   \n\t" })).toMatchObject({
      ok: false,
      fieldErrors: { name: "Enter a revision name." },
    });
    expect(validateCreateRevisionInput({})).toMatchObject({
      ok: false,
      fieldErrors: { name: "Enter a revision name." },
    });
    expect(validateCreateRevisionInput({ name: 7 })).toMatchObject({
      ok: false,
      fieldErrors: { name: "Enter a revision name." },
    });
    const oversized = "x".repeat(revisionLimits.nameMaxLength + 1);
    expect(validateCreateRevisionInput({ name: oversized })).toMatchObject({
      ok: false,
      fieldErrors: {
        name: `Revision names must be at most ${revisionLimits.nameMaxLength} characters.`,
      },
    });
    // The limit is measured after trimming.
    const padded = `  ${"x".repeat(revisionLimits.nameMaxLength)}  `;
    expect(validateCreateRevisionInput({ name: padded })).toMatchObject({
      ok: true,
    });
  });

  test("collects several field errors at once", () => {
    const parsed = validateCreateRevisionInput({ name: "", extra: 1 });
    expect(parsed).toMatchObject({ ok: false });
    const fieldErrors = (parsed as { fieldErrors: Record<string, string> })
      .fieldErrors;
    expect(Object.keys(fieldErrors).sort()).toEqual(["extra", "name"]);
  });
});
