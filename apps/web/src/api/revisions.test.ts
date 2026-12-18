import { afterEach, describe, expect, test, vi } from "vitest";
import {
  diagramLimits,
  revisionLimits,
  type DiagramDocument,
} from "@parley/shared";
import type { ApiResult } from "./client.ts";
import { createRevision, getRevision, listRevisions } from "./revisions.ts";

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const DIAGRAM_ID = "33333333-3333-4333-8333-333333333333";
const REVISION_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_REVISION_ID = "66666666-6666-4666-8666-666666666667";
const OTHER_DIAGRAM_ID = "99999999-9999-4999-8999-999999999999";
const AUTHOR_ID = "11111111-1111-4111-8111-111111111111";

const AUTHOR = { id: AUTHOR_ID, displayName: "Ada Owner" };

const SOURCE_VERSION = 7;

const DOCUMENT: DiagramDocument = {
  schemaVersion: 1,
  version: SOURCE_VERSION,
  nodes: [
    {
      id: "node-1",
      type: "router",
      position: { x: 0, y: 0 },
      label: "Edge router",
    },
    {
      id: "node-2",
      type: "shape",
      shape: "rectangle",
      position: { x: 120, y: 40 },
      label: "Firewall",
      colorToken: "danger",
      fill: "none",
    },
  ],
  edges: [
    {
      id: "edge-1",
      source: "node-1",
      target: "node-2",
      label: "peer",
      colorToken: "accent",
    },
  ],
};

const SUMMARY = {
  id: REVISION_ID,
  diagramId: DIAGRAM_ID,
  name: "Before change",
  sourceVersion: SOURCE_VERSION,
  author: AUTHOR,
  createdAt: "2026-12-17T09:00:00.000Z",
};

const DETAIL = { ...SUMMARY, document: DOCUMENT };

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

describe("revision list API", () => {
  test("uses the same-origin nested GET and preserves server order", async () => {
    const older = { ...SUMMARY };
    const newer = {
      ...SUMMARY,
      id: OTHER_REVISION_ID,
      createdAt: "2026-12-17T10:30:00.000Z",
    };
    const fetchMock = vi.fn(async () =>
      jsonResponse({ revisions: [older, newer] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await listRevisions(WORKSPACE_ID, DIAGRAM_ID);

    expect(result).toEqual({ ok: true, data: { revisions: [older, newer] } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/revisions`,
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
        return jsonResponse({ revisions: [] });
      }),
    );

    const result = await listRevisions(
      WORKSPACE_ID,
      DIAGRAM_ID,
      controller.signal,
    );

    expect(result).toEqual({ ok: true, data: { revisions: [] } });
    expect(capturedInit?.signal).toBe(controller.signal);
  });

  test("encodes the workspace and diagram ids into the path", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ revisions: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await listRevisions("ws id/1", "diagram #2");

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${encodeURIComponent("ws id/1")}/diagrams/${encodeURIComponent("diagram #2")}/revisions`,
      expect.anything(),
    );
  });

  test("rejects a revision that describes a different diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          revisions: [{ ...SUMMARY, diagramId: OTHER_DIAGRAM_ID }],
        }),
      ),
    );

    invalidResult(await listRevisions(WORKSPACE_ID, DIAGRAM_ID));
  });

  test("rejects list metadata with malformed fields", async () => {
    const malformed = [
      { ...SUMMARY, id: "not-a-uuid" },
      { ...SUMMARY, name: "" },
      { ...SUMMARY, name: "   " },
      { ...SUMMARY, name: "n".repeat(revisionLimits.nameMaxLength + 1) },
      { ...SUMMARY, sourceVersion: 0 },
      { ...SUMMARY, sourceVersion: diagramLimits.maxExpectedVersion + 1 },
      { ...SUMMARY, sourceVersion: 1.5 },
      { ...SUMMARY, author: { id: AUTHOR_ID } },
      { ...SUMMARY, createdAt: "not a timestamp" },
    ];
    for (const revision of malformed) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonResponse({ revisions: [revision] })),
      );

      invalidResult(await listRevisions(WORKSPACE_ID, DIAGRAM_ID));
    }
  });

  test("rejects a list response that is not a revisions array", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ revisions: { id: REVISION_ID } })),
    );

    invalidResult(await listRevisions(WORKSPACE_ID, DIAGRAM_ID));
  });

  test("maps the sanitized error envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => errorResponse(404, "NOT_FOUND", "Diagram not found.")),
    );

    const result = await listRevisions(WORKSPACE_ID, DIAGRAM_ID);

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

    invalidResult(await listRevisions(WORKSPACE_ID, DIAGRAM_ID));
  });

  test("treats an unexpected success status as an invalid response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ revisions: [] }, 201)),
    );

    invalidResult(await listRevisions(WORKSPACE_ID, DIAGRAM_ID));
  });
});

describe("revision create API", () => {
  test("posts only the name to the nested route and requires 201", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ revision: DETAIL }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await createRevision(WORKSPACE_ID, DIAGRAM_ID, {
      name: SUMMARY.name,
    });

    expect(result).toEqual({ ok: true, data: { revision: DETAIL } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/revisions`,
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
    expect(capturedInit?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      name: SUMMARY.name,
    });
  });

  test("accepts the trimmed name the server echoes back", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ revision: DETAIL }, 201)),
    );

    const result = await createRevision(WORKSPACE_ID, DIAGRAM_ID, {
      name: `  ${SUMMARY.name}  `,
    });

    expect(result).toEqual({ ok: true, data: { revision: DETAIL } });
  });

  test("rejects a created revision with a different echoed name", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ revision: { ...DETAIL, name: "Some other name" } }, 201),
      ),
    );

    invalidResult(
      await createRevision(WORKSPACE_ID, DIAGRAM_ID, { name: SUMMARY.name }),
    );
  });

  test("rejects a created revision that describes a different diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { revision: { ...DETAIL, diagramId: OTHER_DIAGRAM_ID } },
          201,
        ),
      ),
    );

    invalidResult(
      await createRevision(WORKSPACE_ID, DIAGRAM_ID, { name: SUMMARY.name }),
    );
  });

  test("rejects a created revision whose document disagrees with sourceVersion", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            revision: {
              ...DETAIL,
              document: { ...DOCUMENT, version: SOURCE_VERSION + 1 },
            },
          },
          201,
        ),
      ),
    );

    invalidResult(
      await createRevision(WORKSPACE_ID, DIAGRAM_ID, { name: SUMMARY.name }),
    );
  });

  test("rejects a created revision with an invalid document shape", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            revision: {
              ...DETAIL,
              document: {
                ...DOCUMENT,
                nodes: [{ id: "node-1", type: "router", position: "nope" }],
              },
            },
          },
          201,
        ),
      ),
    );

    invalidResult(
      await createRevision(WORKSPACE_ID, DIAGRAM_ID, { name: SUMMARY.name }),
    );
  });

  test("rejects a created revision that fails the document bounds guard", async () => {
    // An edge pointing at a node that does not exist fails the shared
    // documentValidationMessage guard even though the structure is valid.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            revision: {
              ...DETAIL,
              document: {
                ...DOCUMENT,
                edges: [{ id: "edge-1", source: "node-1", target: "ghost" }],
              },
            },
          },
          201,
        ),
      ),
    );

    invalidResult(
      await createRevision(WORKSPACE_ID, DIAGRAM_ID, { name: SUMMARY.name }),
    );
  });

  test("surfaces the server field errors for an exhausted revision bound", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "Check the highlighted fields.",
          {
            form: `This diagram has reached the maximum of ${revisionLimits.maxRevisionsPerDiagram} revisions.`,
          },
        ),
      ),
    );

    const result = await createRevision(WORKSPACE_ID, DIAGRAM_ID, {
      name: SUMMARY.name,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("VALIDATION_ERROR");
      expect(result.error.fieldErrors?.form).toContain(
        String(revisionLimits.maxRevisionsPerDiagram),
      );
    }
  });

  test("treats a 200 create response as an invalid response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ revision: DETAIL }, 200)),
    );

    invalidResult(
      await createRevision(WORKSPACE_ID, DIAGRAM_ID, { name: SUMMARY.name }),
    );
  });
});

describe("revision detail API", () => {
  test("uses the same-origin nested retrieval route and requires 200", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ revision: DETAIL }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID);

    expect(result).toEqual({ ok: true, data: { revision: DETAIL } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/revisions/${REVISION_ID}`,
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
        headers: { accept: "application/json" },
      }),
    );
  });

  test("preserves a saved node size in a revision snapshot", async () => {
    const sizedDocument: DiagramDocument = {
      ...DOCUMENT,
      nodes: [
        { ...DOCUMENT.nodes[0]!, size: { width: 240, height: 96 } },
        ...DOCUMENT.nodes.slice(1),
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ revision: { ...DETAIL, document: sizedDocument } }),
      ),
    );

    const result = await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID);

    expect(result).toEqual({
      ok: true,
      data: { revision: { ...DETAIL, document: sizedDocument } },
    });
  });

  test("rejects a revision snapshot with an invalid node size", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          revision: {
            ...DETAIL,
            document: {
              ...DOCUMENT,
              nodes: [
                {
                  ...DOCUMENT.nodes[0]!,
                  size: { width: 10, height: 96 },
                },
                ...DOCUMENT.nodes.slice(1),
              ],
            },
          },
        }),
      ),
    );

    invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
  });

  test("preserves Diamond, Parallelogram and rounding in a revision snapshot and rejects invalid rounding", async () => {
    const roundedDocument: DiagramDocument = {
      ...DOCUMENT,
      nodes: [
        {
          id: "node-diamond",
          type: "shape",
          shape: "diamond",
          position: { x: 0, y: 0 },
          label: "Decision",
          cornerRounding: 50,
        },
        {
          id: "node-parallelogram",
          type: "shape",
          shape: "parallelogram",
          position: { x: 180, y: 0 },
          label: "Input",
          cornerRounding: 25,
        },
      ],
      edges: [],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ revision: { ...DETAIL, document: roundedDocument } }),
      ),
    );
    expect(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID)).toEqual({
      ok: true,
      data: { revision: { ...DETAIL, document: roundedDocument } },
    });

    for (const nodes of [
      [{ ...roundedDocument.nodes[0]!, cornerRounding: 101 }],
      [
        {
          id: "node-ellipse",
          type: "shape",
          shape: "ellipse",
          position: { x: 0, y: 0 },
          label: "Ellipse",
          cornerRounding: 20,
        },
      ],
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            revision: {
              ...DETAIL,
              document: { ...roundedDocument, nodes },
            },
          }),
        ),
      );
      invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
    }
  });

  test("preserves connection arrowheads in a revision snapshot and rejects invalid values", async () => {
    const arrowDocument: DiagramDocument = {
      ...DOCUMENT,
      edges: [
        {
          ...DOCUMENT.edges[0]!,
          startArrowhead: "arrow",
          endArrowhead: "none",
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ revision: { ...DETAIL, document: arrowDocument } }),
      ),
    );
    expect(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID)).toEqual({
      ok: true,
      data: { revision: { ...DETAIL, document: arrowDocument } },
    });

    for (const invalid of ["triangle", "", null, 1, true]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            revision: {
              ...DETAIL,
              document: {
                ...DOCUMENT,
                edges: [
                  {
                    ...DOCUMENT.edges[0]!,
                    endArrowhead: invalid as never,
                  },
                ],
              },
            },
          }),
        ),
      );
      invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
    }
  });

  test("preserves connection bend points in a revision snapshot and rejects invalid or excessive lists", async () => {
    const bendPoints = [
      { x: 220, y: 40 },
      { x: 260, y: 140 },
    ];
    const routedDocument: DiagramDocument = {
      ...DOCUMENT,
      edges: [{ ...DOCUMENT.edges[0]!, bendPoints }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ revision: { ...DETAIL, document: routedDocument } }),
      ),
    );
    expect(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID)).toEqual({
      ok: true,
      data: { revision: { ...DETAIL, document: routedDocument } },
    });

    for (const invalid of [
      [],
      null,
      [{ x: Number.NaN, y: 0 }],
      [{ x: 0, y: 1_000_001 }],
      [{ x: 0, y: 0, extra: true }],
      Array.from({ length: diagramLimits.maxBendPoints + 1 }, (_, index) => ({
        x: index,
        y: 0,
      })),
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            revision: {
              ...DETAIL,
              document: {
                ...DOCUMENT,
                edges: [
                  { ...DOCUMENT.edges[0]!, bendPoints: invalid as never },
                ],
              },
            },
          }),
        ),
      );
      invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
    }
  });

  test("parses endpoint sides in revisions and rejects invalid values", async () => {
    const arrowDocument: DiagramDocument = {
      ...DOCUMENT,
      edges: [
        {
          ...DOCUMENT.edges[0]!,
          sourceSide: "left",
          targetSide: "left",
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ revision: { ...DETAIL, document: arrowDocument } }),
      ),
    );
    expect(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID)).toEqual({
      ok: true,
      data: { revision: { ...DETAIL, document: arrowDocument } },
    });

    for (const invalid of ["top", "Left", null, 1]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            revision: {
              ...DETAIL,
              document: {
                ...DOCUMENT,
                edges: [
                  {
                    ...DOCUMENT.edges[0]!,
                    targetSide: invalid as never,
                  },
                ],
              },
            },
          }),
        ),
      );
      invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
    }
  });

  test("accepts a revision snapshot with Queue and Worker nodes and rejects near-matches", async () => {
    const documentWithAsyncNodes: DiagramDocument = {
      ...DOCUMENT,
      nodes: [
        {
          id: "node-queue",
          type: "queue",
          position: { x: 0, y: 0 },
          label: "Order jobs",
        },
        {
          id: "node-worker",
          type: "worker",
          position: { x: 180, y: 0 },
          label: "Order processor",
        },
        {
          id: "node-database",
          type: "database",
          position: { x: 360, y: 0 },
          label: "Orders DB",
        },
      ],
      edges: [
        {
          id: "edge-queue-worker",
          source: "node-queue",
          target: "node-worker",
          label: "Deliver job",
          endArrowhead: "arrow",
        },
        {
          id: "edge-worker-db",
          source: "node-worker",
          target: "node-database",
          label: "Write order record",
          endArrowhead: "arrow",
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          revision: { ...DETAIL, document: documentWithAsyncNodes },
        }),
      ),
    );
    expect(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID)).toEqual({
      ok: true,
      data: { revision: { ...DETAIL, document: documentWithAsyncNodes } },
    });

    for (const type of [
      "Queue",
      "Worker",
      "queues",
      "workers",
      "message-queue",
      "queue-node",
      "worker-node",
      "job-worker",
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            revision: {
              ...DETAIL,
              document: {
                ...DOCUMENT,
                nodes: [
                  {
                    id: "node-1",
                    type,
                    position: { x: 0, y: 0 },
                    label: "X",
                  },
                ],
                edges: [],
              },
            },
          }),
        ),
      );
      invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
    }
  });

  test("rejects a revision with a different revision id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ revision: { ...DETAIL, id: OTHER_REVISION_ID } }),
      ),
    );

    invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
  });

  test("rejects a revision that describes a different diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          revision: { ...DETAIL, diagramId: OTHER_DIAGRAM_ID },
        }),
      ),
    );

    invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
  });

  test("rejects a revision whose document disagrees with sourceVersion", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          revision: {
            ...DETAIL,
            sourceVersion: SOURCE_VERSION + 1,
          },
        }),
      ),
    );

    invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
  });

  test("rejects a revision document with an invalid node shape", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          revision: {
            ...DETAIL,
            document: {
              ...DOCUMENT,
              nodes: [
                {
                  id: "node-1",
                  type: "router",
                  position: { x: 0, y: 0 },
                  label: 42,
                },
              ],
            },
          },
        }),
      ),
    );

    invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
  });

  test("rejects a revision document with an unsupported schema version", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          revision: {
            ...DETAIL,
            document: { ...DOCUMENT, schemaVersion: 2 },
          },
        }),
      ),
    );

    invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
  });

  test("rejects a revision response without a revision object", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ revision: SUMMARY })),
    );

    invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
  });

  test("maps the sanitized not-found envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => errorResponse(404, "NOT_FOUND", "Revision not found.")),
    );

    const result = await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID);

    expect(result).toEqual({
      ok: false,
      error: {
        status: 404,
        code: "NOT_FOUND",
        message: "Revision not found.",
      },
    });
  });

  test("rejects a non-JSON successful body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<html>", {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );

    invalidResult(await getRevision(WORKSPACE_ID, DIAGRAM_ID, REVISION_ID));
  });
});

describe("revision API transport failures", () => {
  test("maps network failures to the sanitized network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );

    const result = await listRevisions(WORKSPACE_ID, DIAGRAM_ID);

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

    const result = await getRevision(
      WORKSPACE_ID,
      DIAGRAM_ID,
      REVISION_ID,
      controller.signal,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("REQUEST_ABORTED");
    }
  });
});
