import { afterEach, describe, expect, test, vi } from "vitest";
import { createDiagram, getDiagram, listDiagrams } from "./diagrams.ts";

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_WORKSPACE_ID = "55555555-5555-4555-8555-555555555555";
const DIAGRAM_ID = "33333333-3333-4333-8333-333333333333";
const CREATOR_ID = "11111111-1111-4111-8111-111111111111";

const EMPTY_DOCUMENT = {
  schemaVersion: 1,
  version: 1,
  nodes: [],
  edges: [],
};

const DIAGRAM_SUMMARY = {
  id: DIAGRAM_ID,
  workspaceId: WORKSPACE_ID,
  name: "Checkout topology",
  createdBy: CREATOR_ID,
  version: 1,
  createdAt: "2026-12-15T10:00:00.000Z",
  updatedAt: "2026-12-16T11:00:00.000Z",
};

const DIAGRAM_DETAIL = {
  ...DIAGRAM_SUMMARY,
  document: EMPTY_DOCUMENT,
};

const DOCUMENT_WITH_ELEMENTS = {
  schemaVersion: 1,
  version: 3,
  nodes: [
    {
      id: "node-1",
      type: "router",
      position: { x: 12.5, y: -4 },
      label: "Core router",
    },
    {
      id: "node-2",
      type: "text",
      position: { x: 0, y: 0 },
      label: "Note",
      shape: "rectangle",
      colorToken: "accent",
    },
  ],
  edges: [{ id: "edge-1", source: "node-1", target: "node-2", label: "link" }],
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("diagram list API", () => {
  test("uses the same-origin GET and preserves server order", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        diagrams: [
          {
            ...DIAGRAM_SUMMARY,
            id: "44444444-4444-4444-8444-444444444444",
            name: "Newer diagram",
            updatedAt: "2026-12-16T12:00:00.000Z",
          },
          DIAGRAM_SUMMARY,
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await listDiagrams(WORKSPACE_ID);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.diagrams).toHaveLength(2);
      expect(result.data.diagrams[0]?.name).toBe("Newer diagram");
    }
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams`,
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
      }),
    );
  });

  test("rejects a successful non-200 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ diagrams: [] }, 201)),
    );

    const result = await listDiagrams(WORKSPACE_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("maps validation and outsider 404 errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "Check the highlighted fields.",
          { id: "Enter a valid identifier." },
        ),
      ),
    );
    const badRequest = await listDiagrams("not-a-uuid");
    expect(badRequest.ok).toBe(false);
    if (!badRequest.ok) {
      expect(badRequest.error.code).toBe("VALIDATION_ERROR");
      expect(badRequest.error.fieldErrors).toEqual({
        id: "Enter a valid identifier.",
      });
    }

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(404, "NOT_FOUND", "Workspace not found."),
      ),
    );
    const outsider = await listDiagrams(WORKSPACE_ID);
    expect(outsider).toEqual({
      ok: false,
      error: {
        status: 404,
        code: "NOT_FOUND",
        message: "Workspace not found.",
      },
    });
  });

  test("surfaces session expiry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(401, "UNAUTHENTICATED", "Sign in to continue."),
      ),
    );

    const result = await listDiagrams(WORKSPACE_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(401);
      expect(result.error.code).toBe("UNAUTHENTICATED");
    }
  });
});

describe("diagram create API", () => {
  test("posts the trimmed name and requires a 201 detail response", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ diagram: DIAGRAM_DETAIL }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await createDiagram(WORKSPACE_ID, {
      name: "  Checkout topology  ",
    });

    expect(result).toEqual({ ok: true, data: { diagram: DIAGRAM_DETAIL } });
    expect(capturedInit?.method).toBe("POST");
    expect(capturedInit?.credentials).toBe("same-origin");
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      name: "Checkout topology",
    });
  });

  test("rejects a successful non-201 response and validation errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ diagram: DIAGRAM_DETAIL }, 200)),
    );
    const wrongStatus = await createDiagram(WORKSPACE_ID, { name: "X" });
    expect(wrongStatus.ok).toBe(false);
    if (!wrongStatus.ok) {
      expect(wrongStatus.error.code).toBe("INVALID_RESPONSE");
    }

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "Check the highlighted fields.",
          { name: "Enter a diagram name." },
        ),
      ),
    );
    const invalid = await createDiagram(WORKSPACE_ID, { name: "" });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error.code).toBe("VALIDATION_ERROR");
      expect(invalid.error.fieldErrors).toEqual({
        name: "Enter a diagram name.",
      });
    }
  });

  test("rejects a created response paired with another workspace", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { diagram: { ...DIAGRAM_DETAIL, workspaceId: OTHER_WORKSPACE_ID } },
          201,
        ),
      ),
    );

    const result = await createDiagram(WORKSPACE_ID, { name: "X" });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("diagram nested retrieval API", () => {
  test("requests the encoded nested path and narrows the detail", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ diagram: DIAGRAM_DETAIL }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);

    expect(result).toEqual({ ok: true, data: { diagram: DIAGRAM_DETAIL } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}`,
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
      }),
    );
  });

  test("parses document elements and counts them", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          diagram: {
            ...DIAGRAM_SUMMARY,
            version: 3,
            document: DOCUMENT_WITH_ELEMENTS,
          },
        }),
      ),
    );

    const result = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(true);
    if (result.ok) {
      const document = result.data.diagram.document;
      expect(document.nodes).toHaveLength(2);
      expect(document.nodes[0]).toEqual({
        id: "node-1",
        type: "router",
        position: { x: 12.5, y: -4 },
        label: "Core router",
      });
      expect(document.nodes[1]?.shape).toBe("rectangle");
      expect(document.edges).toHaveLength(1);
      expect(document.nodes.length + document.edges.length).toBe(3);
    }
  });

  test("preserves validated fill on fetched shapes", async () => {
    for (const fill of ["none", "#12A4D9", "success", "#12a4d9", "unknown"]) {
      const shape = { ...DOCUMENT_WITH_ELEMENTS.nodes[1], type: "shape", fill };
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            diagram: {
              ...DIAGRAM_SUMMARY,
              version: 3,
              document: {
                ...DOCUMENT_WITH_ELEMENTS,
                nodes: [DOCUMENT_WITH_ELEMENTS.nodes[0], shape],
              },
            },
          }),
        ),
      );
      const result = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);
      const valid = fill !== "#12a4d9" && fill !== "unknown";
      expect(result.ok).toBe(valid);
      if (result.ok)
        expect(result.data.diagram.document.nodes[1]?.fill).toBe(fill);
    }
  });

  test("accepts Client and Load balancer nodes from a saved diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          diagram: {
            ...DIAGRAM_SUMMARY,
            version: 3,
            document: {
              ...DOCUMENT_WITH_ELEMENTS,
              nodes: [
                {
                  id: "node-client",
                  type: "client",
                  position: { x: 0, y: 0 },
                  label: "Client",
                },
                {
                  id: "node-lb",
                  type: "load-balancer",
                  position: { x: 180, y: 0 },
                  label: "Load balancer",
                },
                {
                  id: "node-server",
                  type: "server",
                  position: { x: 360, y: 0 },
                  label: "Old checkout",
                },
              ],
              edges: [
                { id: "edge-1", source: "node-client", target: "node-lb" },
                { id: "edge-2", source: "node-lb", target: "node-server" },
              ],
            },
          },
        }),
      ),
    );

    const result = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(
        result.data.diagram.document.nodes.map((node) => node.type),
      ).toEqual(["client", "load-balancer", "server"]);
      expect(result.data.diagram.document.nodes[0]?.shape).toBeUndefined();
    }
  });

  test("accepts a Component node from a saved diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          diagram: {
            ...DIAGRAM_SUMMARY,
            version: 3,
            document: {
              ...DOCUMENT_WITH_ELEMENTS,
              nodes: [
                {
                  id: "node-component",
                  type: "component",
                  position: { x: 0, y: 0 },
                  label: "Component",
                },
                {
                  id: "node-database",
                  type: "database",
                  position: { x: 180, y: 0 },
                  label: "PostgreSQL",
                },
              ],
              edges: [
                {
                  id: "edge-1",
                  source: "node-component",
                  target: "node-database",
                  label: "SQL",
                },
              ],
            },
          },
        }),
      ),
    );

    const result = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(
        result.data.diagram.document.nodes.map((node) => node.type),
      ).toEqual(["component", "database"]);
      expect(result.data.diagram.document.nodes[0]?.shape).toBeUndefined();
      expect(result.data.diagram.document.nodes[0]?.label).toBe("Component");
    }
  });

  test("accepts Queue and Worker nodes from a saved diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          diagram: {
            ...DIAGRAM_SUMMARY,
            version: 3,
            document: {
              ...DOCUMENT_WITH_ELEMENTS,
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
            },
          },
        }),
      ),
    );

    const result = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(
        result.data.diagram.document.nodes.map((node) => node.type),
      ).toEqual(["queue", "worker", "database"]);
      expect(result.data.diagram.document.nodes[0]?.shape).toBeUndefined();
      expect(result.data.diagram.document.nodes[0]?.label).toBe("Order jobs");
    }
  });

  test("accepts endpoint arrowheads on diagram edges and rejects invalid values", async () => {
    const edge = {
      id: "edge-1",
      source: "node-1",
      target: "node-2",
      label: "Yes",
      colorToken: "accent",
      startArrowhead: "arrow",
      endArrowhead: "none",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          diagram: {
            ...DIAGRAM_SUMMARY,
            version: 3,
            document: {
              ...EMPTY_DOCUMENT,
              version: 3,
              nodes: DOCUMENT_WITH_ELEMENTS.nodes,
              edges: [edge],
            },
          },
        }),
      ),
    );
    const valid = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.diagram.document.edges).toEqual([edge]);
    }

    for (const invalid of ["triangle", "", null, 1, true]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            diagram: {
              ...DIAGRAM_SUMMARY,
              version: 3,
              document: {
                ...EMPTY_DOCUMENT,
                version: 3,
                nodes: DOCUMENT_WITH_ELEMENTS.nodes,
                edges: [{ ...edge, endArrowhead: invalid }],
              },
            },
          }),
        ),
      );
      expect((await getDiagram(WORKSPACE_ID, DIAGRAM_ID)).ok).toBe(false);
    }
  });

  test("parses endpoint sides on diagram edges and rejects invalid values", async () => {
    const edge = {
      id: "edge-1",
      source: "node-1",
      target: "node-2",
      label: "Yes",
      colorToken: "accent",
      sourceSide: "left",
      targetSide: "left",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          diagram: {
            ...DIAGRAM_SUMMARY,
            version: 3,
            document: {
              ...EMPTY_DOCUMENT,
              version: 3,
              nodes: DOCUMENT_WITH_ELEMENTS.nodes,
              edges: [edge],
            },
          },
        }),
      ),
    );
    const valid = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.diagram.document.edges).toEqual([edge]);
    }

    for (const invalid of ["top", "Left", null, 1]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            diagram: {
              ...DIAGRAM_SUMMARY,
              version: 3,
              document: {
                ...EMPTY_DOCUMENT,
                version: 3,
                nodes: DOCUMENT_WITH_ELEMENTS.nodes,
                edges: [{ ...edge, targetSide: invalid }],
              },
            },
          }),
        ),
      );
      expect((await getDiagram(WORKSPACE_ID, DIAGRAM_ID)).ok).toBe(false);
    }
  });

  test("parses bend points on diagram edges and rejects invalid or excessive lists", async () => {
    const bendPoints = [
      { x: 220, y: 40 },
      { x: 260, y: 140 },
    ];
    const edge = {
      id: "edge-1",
      source: "node-1",
      target: "node-2",
      label: "Yes",
      colorToken: "accent",
      sourceSide: "left",
      targetSide: "left",
      bendPoints,
    };
    const responseFor = (candidate: Record<string, unknown>) =>
      jsonResponse({
        diagram: {
          ...DIAGRAM_SUMMARY,
          version: 3,
          document: {
            ...EMPTY_DOCUMENT,
            version: 3,
            nodes: DOCUMENT_WITH_ELEMENTS.nodes,
            edges: [candidate],
          },
        },
      });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responseFor(edge)),
    );
    const valid = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.diagram.document.edges).toEqual([edge]);
    }

    for (const invalid of [
      [],
      null,
      [{ x: Number.NaN, y: 0 }],
      [{ x: 1_000_001, y: 0 }],
      [{ x: 0, y: 0, extra: true }],
      Array.from({ length: 33 }, (_, index) => ({ x: index, y: 0 })),
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => responseFor({ ...edge, bendPoints: invalid })),
      );
      expect((await getDiagram(WORKSPACE_ID, DIAGRAM_ID)).ok).toBe(false);
    }
  });

  test("accepts Diamond, Parallelogram and corner rounding and rejects invalid values", async () => {
    const validNodes = [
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
        cornerRounding: 0,
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          diagram: {
            ...DIAGRAM_SUMMARY,
            version: 3,
            document: {
              ...EMPTY_DOCUMENT,
              version: 3,
              nodes: validNodes,
            },
          },
        }),
      ),
    );
    const valid = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.diagram.document.nodes).toEqual(validNodes);
    }

    const invalidNodes = [
      [{ ...validNodes[0]!, cornerRounding: 101 }],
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
      [
        {
          id: "node-router",
          type: "router",
          position: { x: 0, y: 0 },
          label: "Router",
          cornerRounding: 20,
        },
      ],
    ];
    for (const nodes of invalidNodes) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            diagram: {
              ...DIAGRAM_SUMMARY,
              version: 3,
              document: { ...EMPTY_DOCUMENT, version: 3, nodes },
            },
          }),
        ),
      );
      expect((await getDiagram(WORKSPACE_ID, DIAGRAM_ID)).ok).toBe(false);
    }
  });

  test("maps outsider and mismatched-pair 404s identically", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => errorResponse(404, "NOT_FOUND", "Diagram not found.")),
    );

    const outsider = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);
    const mismatched = await getDiagram(OTHER_WORKSPACE_ID, DIAGRAM_ID);

    for (const result of [outsider, mismatched]) {
      expect(result).toEqual({
        ok: false,
        error: {
          status: 404,
          code: "NOT_FOUND",
          message: "Diagram not found.",
        },
      });
    }
  });

  test("rejects mismatched response identifiers as invalid responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          diagram: {
            ...DIAGRAM_DETAIL,
            id: "44444444-4444-4444-8444-444444444444",
          },
        }),
      ),
    );

    const result = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("rejects malformed documents and version mismatches", async () => {
    const malformed: unknown[] = [
      // summary version does not match document version
      {
        diagram: {
          ...DIAGRAM_DETAIL,
          document: { ...EMPTY_DOCUMENT, version: 2 },
        },
      },
      // invalid schema version
      {
        diagram: {
          ...DIAGRAM_DETAIL,
          document: { ...EMPTY_DOCUMENT, schemaVersion: 2 },
        },
      },
      // non-integer document version
      {
        diagram: {
          ...DIAGRAM_DETAIL,
          document: { ...EMPTY_DOCUMENT, version: 1.5 },
        },
      },
      // nodes is not an array
      {
        diagram: {
          ...DIAGRAM_DETAIL,
          document: { ...EMPTY_DOCUMENT, nodes: "none" },
        },
      },
      // a node without a position
      {
        diagram: {
          ...DIAGRAM_DETAIL,
          version: 2,
          document: {
            ...EMPTY_DOCUMENT,
            version: 2,
            nodes: [{ id: "node-1", type: "router", label: "x" }],
          },
        },
      },
      // a node with an unknown type, including near-matches of the new types
      ...[
        "mystery",
        "Client",
        "Load balancer",
        "loadbalancer",
        "uml-component",
        "Component",
        "components",
        "component-diagram",
        "uml",
        "Queue",
        "Worker",
        "queues",
        "workers",
        "message-queue",
        "queue-node",
        "worker-node",
        "job-worker",
      ].map((type) => ({
        diagram: {
          ...DIAGRAM_DETAIL,
          version: 2,
          document: {
            ...EMPTY_DOCUMENT,
            version: 2,
            nodes: [
              {
                id: "node-1",
                type,
                position: { x: 0, y: 0 },
                label: "x",
              },
            ],
          },
        },
      })),
      // a document is missing entirely
      { diagram: { ...DIAGRAM_SUMMARY } },
    ];

    for (const body of malformed) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonResponse(body)),
      );
      const result = await getDiagram(WORKSPACE_ID, DIAGRAM_ID);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("INVALID_RESPONSE");
      }
    }
  });
});
