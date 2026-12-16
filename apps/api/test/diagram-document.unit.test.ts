import { describe, expect, test } from "vitest";
import { diagramLimits, type DiagramDocument } from "@parley/shared";
import {
  DIAGRAM_COLOR_TOKEN_MAX_LENGTH,
  DIAGRAM_COORDINATE_LIMIT,
  DIAGRAM_ELEMENT_ID_MAX_LENGTH,
  DIAGRAM_LABEL_MAX_LENGTH,
  DIAGRAM_MAX_EDGES,
  DIAGRAM_MAX_EXPECTED_VERSION,
  DIAGRAM_MAX_NODES,
  validateSaveDiagramInput,
} from "../src/diagrams/validation.ts";

// The body shape is deliberately typed as unknown so the rejection cases can
// carry malformed and extra-key payloads without fighting the contract types.
function bodyWith(document: unknown): unknown {
  return { document };
}

function validDocument(
  overrides: Partial<DiagramDocument> = {},
): DiagramDocument {
  return {
    schemaVersion: 1,
    version: 3,
    nodes: [
      {
        id: "node-1",
        type: "shape",
        position: { x: -12.5, y: 0 },
        label: "Core router",
        shape: "rectangle",
        colorToken: "primary-2",
      },
      {
        id: "node-2",
        type: "router",
        position: { x: 1_000_000, y: -1 },
        label: "",
      },
    ],
    edges: [
      { id: "edge-1", source: "node-1", target: "node-2", label: "peer" },
      // Self-referencing edges are legal.
      { id: "edge-2", source: "node-2", target: "node-2" },
    ],
    ...overrides,
  };
}

function expectRejected(
  body: unknown,
  expectedFields: string | string[],
): void {
  const result = validateSaveDiagramInput(body);
  expect(result.ok).toBe(false);
  if (result.ok) {
    return;
  }
  for (const field of [expectedFields].flat()) {
    expect(Object.keys(result.fieldErrors)).toContain(field);
  }
  // Every rejection must carry at least one concrete message.
  for (const message of Object.values(result.fieldErrors)) {
    expect(message.length).toBeGreaterThan(0);
  }
}

function expectFieldUnder(path: string, body: unknown): void {
  const result = validateSaveDiagramInput(body);
  expect(result.ok).toBe(false);
  if (result.ok) {
    return;
  }
  expect(
    Object.keys(result.fieldErrors).some((key) => key.startsWith(path)),
  ).toBe(true);
}

describe("validateSaveDiagramInput", () => {
  test("accepts a valid document and rebuilds it canonically", () => {
    const result = validateSaveDiagramInput(bodyWith(validDocument()));
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value).toEqual(validDocument());
    // The returned document carries exactly the contract keys.
    expect(Object.keys(result.value).sort()).toEqual([
      "edges",
      "nodes",
      "schemaVersion",
      "version",
    ]);
    expect(Object.keys(result.value.nodes[0]!).sort()).toEqual([
      "colorToken",
      "id",
      "label",
      "position",
      "shape",
      "type",
    ]);
    expect(Object.keys(result.value.edges[0]!).sort()).toEqual([
      "id",
      "label",
      "source",
      "target",
    ]);
  });

  test("accepts an empty document at any valid version", () => {
    const result = validateSaveDiagramInput(
      bodyWith({ schemaVersion: 1, version: 1, nodes: [], edges: [] }),
    );
    expect(result.ok).toBe(true);
  });

  test("rejects malformed bodies and missing documents", () => {
    expectRejected(null, "form");
    expectRejected("document", "form");
    expectRejected([], "form");
    expectRejected({}, "document");
    expectRejected({ document: null }, "document");
    expectRejected({ document: "diagram" }, "document");
    expectRejected({ document: [] }, "document");
  });

  test("rejects unsupported keys at every level", () => {
    expectRejected(
      { document: validDocument(), workspaceId: "x" },
      "workspaceId",
    );
    expectRejected(
      bodyWith({ ...validDocument(), expectedVersion: 2 }),
      "document.expectedVersion",
    );
    expectFieldUnder(
      "document.nodes[0].data",
      bodyWith({
        ...validDocument(),
        nodes: [{ ...validDocument().nodes[0], data: {} }],
      }),
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ ...validDocument().nodes[0], selected: true, width: 100 }],
      }),
      ["document.nodes[0].selected", "document.nodes[0].width"],
    );
    expectFieldUnder(
      "document.nodes[0].position.z",
      bodyWith({
        ...validDocument(),
        nodes: [
          {
            ...validDocument().nodes[0],
            position: { x: 0, y: 0, z: 0 },
          },
        ],
      }),
    );
    expectFieldUnder(
      "document.edges[0].style",
      bodyWith({
        ...validDocument(),
        edges: [{ ...validDocument().edges[0], style: {} }],
      }),
    );
  });

  test("records a field error for an own __proto__ root key", () => {
    // JSON.parse creates an own enumerable "__proto__" property (it does not
    // go through the Object.prototype setter). A plain {} error map would
    // swallow the write, so the map must be null-prototype to record it.
    const body = JSON.parse(
      `{"__proto__":{"clientNote":"x"},"document":${JSON.stringify(
        validDocument(),
      )}}`,
    ) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(body, "__proto__")).toBe(true);
    const result = validateSaveDiagramInput(body);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(Object.keys(result.fieldErrors)).toContain("__proto__");
    expect(result.fieldErrors.__proto__).toBe("This field is not supported.");
  });

  test("rejects bad schemaVersion and version values", () => {
    expectRejected(
      bodyWith({ ...validDocument(), schemaVersion: 2 }),
      "document.schemaVersion",
    );
    expectRejected(
      bodyWith({ ...validDocument(), schemaVersion: "1" }),
      "document.schemaVersion",
    );
    for (const version of [0, -1, 1.5, Number.NaN, "3", 2_147_483_647]) {
      expectRejected(
        bodyWith({ ...validDocument(), version }),
        "document.version",
      );
    }
  });

  test("rejects non-array nodes and edges and over-limit counts", () => {
    expectRejected(
      bodyWith({ ...validDocument(), nodes: {} }),
      "document.nodes",
    );
    expectRejected(
      bodyWith({ ...validDocument(), edges: "none" }),
      "document.edges",
    );

    const manyNodes = Array.from({ length: 501 }, (_, index) => ({
      id: `n-${index}`,
      type: "text",
      position: { x: 0, y: 0 },
      label: "",
    }));
    expectRejected(
      bodyWith({ ...validDocument(), nodes: manyNodes }),
      "document.nodes",
    );

    const nodes = [
      { id: "n", type: "text", position: { x: 0, y: 0 }, label: "" },
    ];
    const manyEdges = Array.from({ length: 1001 }, (_, index) => ({
      id: `e-${index}`,
      source: "n",
      target: "n",
    }));
    expectRejected(
      bodyWith({ ...validDocument(), nodes, edges: manyEdges }),
      "document.edges",
    );
  });

  test("rejects non-object array entries with the offending path", () => {
    expectRejected(
      bodyWith({ ...validDocument(), nodes: ["node"] }),
      "document.nodes[0]",
    );
    expectRejected(
      bodyWith({ ...validDocument(), edges: [null] }),
      "document.edges[0]",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [
          { id: "n", type: "text", position: { x: 0, y: 0 }, label: "" },
          7,
        ],
      }),
      "document.nodes[1]",
    );
  });

  test("rejects duplicate element ids across nodes and edges", () => {
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [
          { id: "dup", type: "text", position: { x: 0, y: 0 }, label: "" },
          { id: "dup", type: "text", position: { x: 0, y: 0 }, label: "" },
        ],
        edges: [],
      }),
      "document.nodes[1].id",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [
          { id: "same", type: "text", position: { x: 0, y: 0 }, label: "" },
        ],
        edges: [{ id: "same", source: "same", target: "same" }],
      }),
      "document.edges[0].id",
    );
  });

  test("rejects dangling edge references but allows self-loops", () => {
    const nodes = [
      { id: "n", type: "text", position: { x: 0, y: 0 }, label: "" },
    ];
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes,
        edges: [{ id: "e", source: "n", target: "ghost" }],
      }),
      "document.edges[0].target",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes,
        edges: [{ id: "e", source: "ghost", target: "n" }],
      }),
      "document.edges[0].source",
    );
    expect(
      validateSaveDiagramInput(
        bodyWith({
          ...validDocument(),
          nodes,
          edges: [{ id: "e", source: "n", target: "n" }],
        }),
      ).ok,
    ).toBe(true);
  });

  test("rejects non-finite and out-of-range positions", () => {
    const base = { id: "n", type: "text", position: { x: 0, y: 0 }, label: "" };
    const positions: unknown[] = [
      { x: Number.POSITIVE_INFINITY, y: 0 },
      { x: 0, y: Number.NaN },
      { x: 1_000_001, y: 0 },
      { x: 0, y: -1_000_001 },
      { x: "0", y: 0 },
      { x: 0 },
      "0,0",
    ];
    for (const position of positions) {
      expectFieldUnder(
        "document.nodes[0].position",
        bodyWith({
          ...validDocument(),
          nodes: [{ ...base, position }],
          edges: [],
        }),
      );
    }
  });

  test("enforces shape rules per node type", () => {
    const shapeBase = {
      id: "n",
      type: "shape",
      position: { x: 0, y: 0 },
      label: "",
    };
    // shape is forbidden on other types and required on "shape" nodes.
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ ...shapeBase, type: "text", shape: "rectangle" }],
        edges: [],
      }),
      "document.nodes[0].shape",
    );
    expectRejected(
      bodyWith({ ...validDocument(), nodes: [shapeBase], edges: [] }),
      "document.nodes[0].shape",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ ...shapeBase, shape: "diamond" }],
        edges: [],
      }),
      "document.nodes[0].shape",
    );
    expect(
      validateSaveDiagramInput(
        bodyWith({
          ...validDocument(),
          nodes: [{ ...shapeBase, shape: "ellipse" }],
          edges: [],
        }),
      ).ok,
    ).toBe(true);
  });

  test("rejects bad node types and missing required fields", () => {
    const base = { id: "n", type: "text", position: { x: 0, y: 0 }, label: "" };
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ ...base, type: "blob" }],
        edges: [],
      }),
      "document.nodes[0].type",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ id: "n", type: "text", position: { x: 0, y: 0 } }],
        edges: [],
      }),
      "document.nodes[0].label",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ type: "text", position: { x: 0, y: 0 }, label: "" }],
        edges: [],
      }),
      "document.nodes[0].id",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ id: "n", type: "text", label: "" }],
        edges: [],
      }),
      "document.nodes[0].position",
    );
  });

  test("enforces label, id and color token limits", () => {
    const base = { id: "n", type: "text", position: { x: 0, y: 0 }, label: "" };
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ ...base, label: "x".repeat(201) }],
        edges: [],
      }),
      "document.nodes[0].label",
    );
    expectRejected(
      bodyWith({ ...validDocument(), nodes: [{ ...base, id: "" }], edges: [] }),
      "document.nodes[0].id",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ ...base, id: "x".repeat(129) }],
        edges: [],
      }),
      "document.nodes[0].id",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ ...base, colorToken: "Upper" }],
        edges: [],
      }),
      "document.nodes[0].colorToken",
    );
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [{ ...base, colorToken: "x".repeat(33) }],
        edges: [],
      }),
      "document.nodes[0].colorToken",
    );
    // Exactly at the limits is accepted.
    expect(
      validateSaveDiagramInput(
        bodyWith({
          ...validDocument(),
          nodes: [
            {
              ...base,
              id: "x".repeat(128),
              label: "y".repeat(200),
              colorToken: "a".repeat(32),
            },
          ],
          edges: [],
        }),
      ).ok,
    ).toBe(true);
    // Empty edge labels are allowed; oversized ones are not.
    expect(
      validateSaveDiagramInput(
        bodyWith({
          ...validDocument(),
          nodes: [base],
          edges: [{ id: "e", source: "n", target: "n", label: "" }],
        }),
      ).ok,
    ).toBe(true);
    expectRejected(
      bodyWith({
        ...validDocument(),
        nodes: [base],
        edges: [{ id: "e", source: "n", target: "n", label: "x".repeat(201) }],
      }),
      "document.edges[0].label",
    );
  });
});

describe("mirrored diagram save limits", () => {
  test("API validation constants match the shared diagramLimits contract", () => {
    // The API keeps local copies of the save-document bounds because Node runs
    // the TypeScript sources directly instead of importing workspace sources at
    // runtime. This drift guard fails loudly if the shared contract and the API
    // mirror ever diverge, so the two can never silently disagree.
    expect(DIAGRAM_MAX_NODES).toBe(diagramLimits.maxNodes);
    expect(DIAGRAM_MAX_EDGES).toBe(diagramLimits.maxEdges);
    expect(DIAGRAM_ELEMENT_ID_MAX_LENGTH).toBe(
      diagramLimits.elementIdMaxLength,
    );
    expect(DIAGRAM_LABEL_MAX_LENGTH).toBe(diagramLimits.labelMaxLength);
    expect(DIAGRAM_COLOR_TOKEN_MAX_LENGTH).toBe(
      diagramLimits.colorTokenMaxLength,
    );
    expect(DIAGRAM_COORDINATE_LIMIT).toBe(diagramLimits.coordinateLimit);
    expect(DIAGRAM_MAX_EXPECTED_VERSION).toBe(diagramLimits.maxExpectedVersion);
  });
});
