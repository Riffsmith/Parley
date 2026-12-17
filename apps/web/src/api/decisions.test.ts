import { afterEach, describe, expect, test, vi } from "vitest";
import { decisionLimits, diagramLimits, revisionLimits } from "@parley/shared";
import type { ApiResult } from "./client.ts";
import { createDecision, listDecisions } from "./decisions.ts";

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const DIAGRAM_ID = "33333333-3333-4333-8333-333333333333";
const DECISION_ID = "77777777-7777-4777-8777-777777777777";
const OTHER_DECISION_ID = "77777777-7777-4777-8777-777777777778";
const REVISION_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_REVISION_ID = "66666666-6666-4666-8666-666666666667";
const OTHER_DIAGRAM_ID = "99999999-9999-4999-8999-999999999999";
const AUTHOR_ID = "11111111-1111-4111-8111-111111111111";

const AUTHOR = { id: AUTHOR_ID, displayName: "Ada Owner" };

const SOURCE_VERSION = 7;

const REVISION = {
  id: REVISION_ID,
  name: "Before change",
  sourceVersion: SOURCE_VERSION,
};

const LINKED_DECISION = {
  id: DECISION_ID,
  diagramId: DIAGRAM_ID,
  title: "Keep the firewall path",
  explanation: "Policy traffic must traverse the firewall.",
  author: AUTHOR,
  revision: REVISION,
  createdAt: "2026-12-17T09:00:00.000Z",
};

const UNLINKED_DECISION = {
  ...LINKED_DECISION,
  id: OTHER_DECISION_ID,
  title: "Document the peer link",
  explanation: "The edge peer label needs an explanation.",
  revision: null,
  createdAt: "2026-12-17T10:30:00.000Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  fieldErrors?: Record<string, string>,
): Response {
  return jsonResponse(
    { error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } },
    status,
  );
}

function invalidResult(result: ApiResult<unknown>) {
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error.code).toBe("INVALID_RESPONSE");
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("decision list API", () => {
  test("uses the same-origin nested GET and preserves server order", async () => {
    // The server returns newest first; the client must not re-sort.
    const newest = UNLINKED_DECISION;
    const older = LINKED_DECISION;
    const fetchMock = vi.fn(async () =>
      jsonResponse({ decisions: [newest, older] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await listDecisions(WORKSPACE_ID, DIAGRAM_ID);

    expect(result).toEqual({ ok: true, data: { decisions: [newest, older] } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/decisions`,
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
        headers: { accept: "application/json" },
      }),
    );
  });

  test("forwards the abort signal when one is supplied", async () => {
    const controller = new AbortController();
    let capturedInit: RequestInit | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (...args: Parameters<typeof fetch>) => {
        capturedInit = args[1];
        return jsonResponse({ decisions: [] });
      }),
    );

    const result = await listDecisions(
      WORKSPACE_ID,
      DIAGRAM_ID,
      controller.signal,
    );

    expect(result).toEqual({ ok: true, data: { decisions: [] } });
    expect(capturedInit?.signal).toBe(controller.signal);
  });

  test("encodes the workspace and diagram ids into the path", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ decisions: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await listDecisions("ws id/1", "diagram #2");

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${encodeURIComponent("ws id/1")}/diagrams/${encodeURIComponent("diagram #2")}/decisions`,
      expect.anything(),
    );
  });

  test("parses a linked and an unlinked decision, dropping extra revision keys", async () => {
    // The list contract never embeds a snapshot document, so an extra key on
    // the revision reference is dropped rather than trusted data.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          decisions: [
            { ...LINKED_DECISION, revision: { ...REVISION, document: {} } },
            UNLINKED_DECISION,
          ],
        }),
      ),
    );

    const result = await listDecisions(WORKSPACE_ID, DIAGRAM_ID);

    expect(result).toEqual({
      ok: true,
      data: { decisions: [LINKED_DECISION, UNLINKED_DECISION] },
    });
  });

  test("rejects a decision that describes a different diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          decisions: [{ ...LINKED_DECISION, diagramId: OTHER_DIAGRAM_ID }],
        }),
      ),
    );

    invalidResult(await listDecisions(WORKSPACE_ID, DIAGRAM_ID));
  });

  test("rejects list metadata with malformed fields", async () => {
    const malformed = [
      { ...LINKED_DECISION, id: "not-a-uuid" },
      { ...LINKED_DECISION, title: "" },
      { ...LINKED_DECISION, title: "   " },
      {
        ...LINKED_DECISION,
        title: "t".repeat(decisionLimits.titleMaxLength + 1),
      },
      { ...LINKED_DECISION, explanation: "" },
      {
        ...LINKED_DECISION,
        explanation: "e".repeat(decisionLimits.explanationMaxLength + 1),
      },
      { ...LINKED_DECISION, author: { id: AUTHOR_ID } },
      { ...LINKED_DECISION, revision: { id: "not-a-uuid" } },
      { ...LINKED_DECISION, revision: { ...REVISION, name: "" } },
      {
        ...LINKED_DECISION,
        revision: {
          ...REVISION,
          name: "n".repeat(revisionLimits.nameMaxLength + 1),
        },
      },
      { ...LINKED_DECISION, revision: { ...REVISION, sourceVersion: 0 } },
      {
        ...LINKED_DECISION,
        revision: {
          ...REVISION,
          sourceVersion: diagramLimits.maxExpectedVersion + 1,
        },
      },
      { ...LINKED_DECISION, revision: { ...REVISION, sourceVersion: 1.5 } },
      { ...LINKED_DECISION, revision: 42 },
      // A missing revision key is malformed: the contract requires null.
      { ...LINKED_DECISION, revision: undefined },
      { ...LINKED_DECISION, createdAt: "not a timestamp" },
    ];
    for (const decision of malformed) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonResponse({ decisions: [decision] })),
      );

      invalidResult(await listDecisions(WORKSPACE_ID, DIAGRAM_ID));
    }
  });

  test("rejects a list response that is not a decisions array", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ decisions: { id: DECISION_ID } })),
    );

    invalidResult(await listDecisions(WORKSPACE_ID, DIAGRAM_ID));
  });

  test("rejects a non-record list body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(null)),
    );

    invalidResult(await listDecisions(WORKSPACE_ID, DIAGRAM_ID));
  });

  test("maps the sanitized error envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => errorResponse(404, "NOT_FOUND", "Diagram not found.")),
    );

    const result = await listDecisions(WORKSPACE_ID, DIAGRAM_ID);

    expect(result).toEqual({
      ok: false,
      error: { status: 404, code: "NOT_FOUND", message: "Diagram not found." },
    });
  });

  test("rejects a non-JSON successful body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("not json", {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );

    invalidResult(await listDecisions(WORKSPACE_ID, DIAGRAM_ID));
  });

  test("treats an unexpected success status as an invalid response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ decisions: [] }, 201)),
    );

    invalidResult(await listDecisions(WORKSPACE_ID, DIAGRAM_ID));
  });
});

describe("decision create API", () => {
  test("posts exactly title, explanation and revisionId to the nested route", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ decision: LINKED_DECISION }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
      title: LINKED_DECISION.title,
      explanation: LINKED_DECISION.explanation,
      revisionId: REVISION_ID,
    });

    expect(result).toEqual({ ok: true, data: { decision: LINKED_DECISION } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/decisions`,
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
    expect(capturedInit?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      title: LINKED_DECISION.title,
      explanation: LINKED_DECISION.explanation,
      revisionId: REVISION_ID,
    });
  });

  test("omits the revisionId key when no revision is linked", async () => {
    let capturedInit: RequestInit | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (...args: Parameters<typeof fetch>) => {
        capturedInit = args[1];
        return jsonResponse({ decision: UNLINKED_DECISION }, 201);
      }),
    );

    const result = await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
      title: UNLINKED_DECISION.title,
      explanation: UNLINKED_DECISION.explanation,
    });

    expect(result).toEqual({ ok: true, data: { decision: UNLINKED_DECISION } });
    const body = JSON.parse(String(capturedInit?.body));
    expect(body).toEqual({
      title: UNLINKED_DECISION.title,
      explanation: UNLINKED_DECISION.explanation,
    });
    expect("revisionId" in body).toBe(false);
  });

  test("omits the revisionId key when the input carries null", async () => {
    let capturedInit: RequestInit | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (...args: Parameters<typeof fetch>) => {
        capturedInit = args[1];
        return jsonResponse({ decision: UNLINKED_DECISION }, 201);
      }),
    );

    const result = await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
      title: UNLINKED_DECISION.title,
      explanation: UNLINKED_DECISION.explanation,
      revisionId: null,
    });

    expect(result).toEqual({ ok: true, data: { decision: UNLINKED_DECISION } });
    const body = JSON.parse(String(capturedInit?.body));
    expect("revisionId" in body).toBe(false);
  });

  test("accepts the trimmed title and explanation the server echoes back", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ decision: LINKED_DECISION }, 201)),
    );

    const result = await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
      title: `  ${LINKED_DECISION.title}  `,
      explanation: `  ${LINKED_DECISION.explanation}  `,
      revisionId: REVISION_ID,
    });

    expect(result).toEqual({ ok: true, data: { decision: LINKED_DECISION } });
  });

  test("rejects a created decision with a different echoed title", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { decision: { ...LINKED_DECISION, title: "Some other title" } },
          201,
        ),
      ),
    );

    invalidResult(
      await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
        title: LINKED_DECISION.title,
        explanation: LINKED_DECISION.explanation,
        revisionId: REVISION_ID,
      }),
    );
  });

  test("rejects a created decision with a different echoed explanation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            decision: {
              ...LINKED_DECISION,
              explanation: "Some other explanation.",
            },
          },
          201,
        ),
      ),
    );

    invalidResult(
      await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
        title: LINKED_DECISION.title,
        explanation: LINKED_DECISION.explanation,
        revisionId: REVISION_ID,
      }),
    );
  });

  test("rejects a created decision linked to a different revision", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            decision: {
              ...LINKED_DECISION,
              revision: { ...REVISION, id: OTHER_REVISION_ID },
            },
          },
          201,
        ),
      ),
    );

    invalidResult(
      await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
        title: LINKED_DECISION.title,
        explanation: LINKED_DECISION.explanation,
        revisionId: REVISION_ID,
      }),
    );
  });

  test("rejects a created decision without a revision when one was requested", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ decision: { ...LINKED_DECISION, revision: null } }, 201),
      ),
    );

    invalidResult(
      await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
        title: LINKED_DECISION.title,
        explanation: LINKED_DECISION.explanation,
        revisionId: REVISION_ID,
      }),
    );
  });

  test("rejects a created decision with a revision when none was requested", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ decision: LINKED_DECISION }, 201)),
    );

    invalidResult(
      await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
        title: LINKED_DECISION.title,
        explanation: LINKED_DECISION.explanation,
      }),
    );
  });

  test("rejects a created decision that describes a different diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { decision: { ...LINKED_DECISION, diagramId: OTHER_DIAGRAM_ID } },
          201,
        ),
      ),
    );

    invalidResult(
      await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
        title: LINKED_DECISION.title,
        explanation: LINKED_DECISION.explanation,
        revisionId: REVISION_ID,
      }),
    );
  });

  test("surfaces the server field errors for a rejected request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "Check the highlighted fields.",
          { revisionId: "Select a revision from this diagram." },
        ),
      ),
    );

    const result = await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
      title: LINKED_DECISION.title,
      explanation: LINKED_DECISION.explanation,
      revisionId: OTHER_REVISION_ID,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(400);
      expect(result.error.code).toBe("VALIDATION_ERROR");
      expect(result.error.fieldErrors?.revisionId).toBe(
        "Select a revision from this diagram.",
      );
    }
  });

  test("treats a 200 create response as an invalid response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ decision: LINKED_DECISION }, 200)),
    );

    invalidResult(
      await createDecision(WORKSPACE_ID, DIAGRAM_ID, {
        title: LINKED_DECISION.title,
        explanation: LINKED_DECISION.explanation,
      }),
    );
  });
});

describe("decision API transport failures", () => {
  test("maps network failures to the sanitized network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );

    const result = await listDecisions(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("NETWORK_ERROR");
      expect(result.error.status).toBe(0);
    }
  });

  test("maps a cancelled request to the sanitized aborted error", async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("aborted", "AbortError");
      }),
    );

    const result = await createDecision(
      WORKSPACE_ID,
      DIAGRAM_ID,
      {
        title: LINKED_DECISION.title,
        explanation: LINKED_DECISION.explanation,
      },
      controller.signal,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("REQUEST_ABORTED");
    }
  });
});
