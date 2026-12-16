import { describe, expect, test } from "vitest";
import { commentLimits } from "@parley/shared";
import {
  COMMENT_ANCHOR_ID_MAX_LENGTH,
  COMMENT_BODY_MAX_LENGTH,
  COMMENT_BODY_MIN_LENGTH,
  COMMENT_MAX_REPLIES_PER_THREAD,
  COMMENT_MAX_THREADS_PER_DIAGRAM,
  validateCreateCommentThreadInput,
  validateThreadReplyInput,
} from "../src/comments/validation.ts";

describe("comment limit drift guard", () => {
  test("mirrors the shared commentLimits exactly", () => {
    expect(COMMENT_BODY_MIN_LENGTH).toBe(commentLimits.bodyMinLength);
    expect(COMMENT_BODY_MAX_LENGTH).toBe(commentLimits.bodyMaxLength);
    expect(COMMENT_MAX_THREADS_PER_DIAGRAM).toBe(
      commentLimits.maxThreadsPerDiagram,
    );
    expect(COMMENT_MAX_REPLIES_PER_THREAD).toBe(
      commentLimits.maxRepliesPerThread,
    );
    expect(COMMENT_ANCHOR_ID_MAX_LENGTH).toBe(commentLimits.anchorIdMaxLength);
  });
});

describe("validateCreateCommentThreadInput", () => {
  const valid = { anchorKind: "node", anchorId: "node-core", body: "Why?" };

  test("accepts a valid thread request and trims the message", () => {
    expect(
      validateCreateCommentThreadInput({ ...valid, body: "  Why?  " }),
    ).toEqual({
      ok: true,
      value: { anchorKind: "node", anchorId: "node-core", body: "Why?" },
    });
  });

  test("accepts an edge anchor kind", () => {
    expect(
      validateCreateCommentThreadInput({ ...valid, anchorKind: "edge" }),
    ).toMatchObject({ ok: true });
  });

  test("rejects non-object bodies", () => {
    for (const body of [null, undefined, "thread", [], 42]) {
      expect(validateCreateCommentThreadInput(body)).toEqual({
        ok: false,
        fieldErrors: { form: "Request body must be a JSON object." },
      });
    }
  });

  test("rejects unsupported keys and the __proto__ root key", () => {
    const parsed = validateCreateCommentThreadInput({
      ...valid,
      resolved: true,
    });
    expect(parsed).toMatchObject({
      ok: false,
      fieldErrors: { resolved: "This field is not supported." },
    });
    const injected: Record<string, unknown> = JSON.parse(
      '{"anchorKind":"node","anchorId":"a","body":"b","__proto__":"x"}',
    );
    const protoParsed = validateCreateCommentThreadInput(injected);
    expect(protoParsed).toMatchObject({ ok: false });
    expect(
      (protoParsed as { fieldErrors: Record<string, string> }).fieldErrors[
        "__proto__"
      ],
    ).toBe("This field is not supported.");
  });

  test("rejects unknown anchor kinds", () => {
    for (const anchorKind of ["vertex", "Node", "", 7, null, undefined]) {
      expect(
        validateCreateCommentThreadInput({ ...valid, anchorKind }),
      ).toMatchObject({
        ok: false,
        fieldErrors: {
          anchorKind: "Anchor the thread to a node or an edge.",
        },
      });
    }
  });

  test("rejects empty and oversized anchor ids without trimming them", () => {
    expect(
      validateCreateCommentThreadInput({ ...valid, anchorId: "" }),
    ).toMatchObject({
      ok: false,
      fieldErrors: { anchorId: expect.any(String) },
    });
    expect(
      validateCreateCommentThreadInput({
        ...valid,
        anchorId: "a".repeat(commentLimits.anchorIdMaxLength + 1),
      }),
    ).toMatchObject({
      ok: false,
      fieldErrors: { anchorId: expect.any(String) },
    });
    // A valid-length id is passed through exactly (element ids are exact).
    const exact = "a".repeat(commentLimits.anchorIdMaxLength);
    expect(
      validateCreateCommentThreadInput({ ...valid, anchorId: exact }),
    ).toEqual({
      ok: true,
      value: { anchorKind: "node", anchorId: exact, body: "Why?" },
    });
  });

  test("rejects empty, whitespace-only and oversized messages", () => {
    expect(
      validateCreateCommentThreadInput({ ...valid, body: "" }),
    ).toMatchObject({ ok: false, fieldErrors: { body: "Enter a message." } });
    expect(
      validateCreateCommentThreadInput({ ...valid, body: "   \n\t" }),
    ).toMatchObject({ ok: false, fieldErrors: { body: "Enter a message." } });
    expect(
      validateCreateCommentThreadInput({ ...valid, body: 5 }),
    ).toMatchObject({ ok: false, fieldErrors: { body: "Enter a message." } });
    const oversized = "x".repeat(commentLimits.bodyMaxLength + 1);
    expect(
      validateCreateCommentThreadInput({ ...valid, body: oversized }),
    ).toMatchObject({
      ok: false,
      fieldErrors: {
        body: `Messages must be at most ${commentLimits.bodyMaxLength} characters.`,
      },
    });
    // The body limit is measured after trimming.
    const padded = `  ${"x".repeat(commentLimits.bodyMaxLength)}  `;
    expect(
      validateCreateCommentThreadInput({ ...valid, body: padded }),
    ).toMatchObject({ ok: true });
  });

  test("collects several field errors at once", () => {
    const parsed = validateCreateCommentThreadInput({
      anchorKind: "vertex",
      anchorId: "",
      body: "",
      extra: 1,
    });
    expect(parsed).toMatchObject({ ok: false });
    const fieldErrors = (parsed as { fieldErrors: Record<string, string> })
      .fieldErrors;
    expect(Object.keys(fieldErrors).sort()).toEqual([
      "anchorId",
      "anchorKind",
      "body",
      "extra",
    ]);
  });
});

describe("validateThreadReplyInput", () => {
  test("accepts a valid reply and trims the message", () => {
    expect(validateThreadReplyInput({ body: "  Agreed.  " })).toEqual({
      ok: true,
      value: { body: "Agreed." },
    });
  });

  test("rejects non-object bodies and unsupported keys", () => {
    expect(validateThreadReplyInput("reply")).toEqual({
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    });
    expect(
      validateThreadReplyInput({ body: "hi", anchorId: "x" }),
    ).toMatchObject({
      ok: false,
      fieldErrors: { anchorId: "This field is not supported." },
    });
  });

  test("rejects empty and oversized messages", () => {
    expect(validateThreadReplyInput({ body: "" })).toMatchObject({
      ok: false,
      fieldErrors: { body: "Enter a message." },
    });
    expect(
      validateThreadReplyInput({
        body: "x".repeat(commentLimits.bodyMaxLength + 1),
      }),
    ).toMatchObject({ ok: false, fieldErrors: { body: expect.any(String) } });
  });
});
