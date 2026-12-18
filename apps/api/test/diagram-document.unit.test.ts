import { describe, expect, test } from "vitest";
import { diagramLimits, type DiagramDocument } from "@parley/shared";
import {
  DIAGRAM_COLOR_TOKEN_MAX_LENGTH,
  DIAGRAM_COORDINATE_LIMIT,
  DIAGRAM_CORNER_ROUNDING_MAX,
  DIAGRAM_CORNER_ROUNDING_MIN,
  DIAGRAM_ELEMENT_ID_MAX_LENGTH,
  DIAGRAM_LABEL_MAX_LENGTH,
  DIAGRAM_MAX_BEND_POINTS,
  DIAGRAM_MAX_EDGES,
  DIAGRAM_MAX_EXPECTED_VERSION,
  DIAGRAM_MAX_NODES,
  DIAGRAM_NODE_DEFAULT_HEIGHT,
  DIAGRAM_NODE_DEFAULT_WIDTH,
  DIAGRAM_NODE_MAX_HEIGHT,
  DIAGRAM_NODE_MAX_WIDTH,
  DIAGRAM_NODE_MIN_HEIGHT,
  DIAGRAM_NODE_MIN_WIDTH,
  parseDiagramOperation,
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

  test("accepts optional canonical node size and keeps legacy nodes without size", () => {
    const legacy = validateSaveDiagramInput(bodyWith(validDocument()));
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) {
      return;
    }
    expect(legacy.value.nodes.every((node) => !("size" in node))).toBe(true);

    const sized = validDocument();
    sized.nodes[0] = {
      ...sized.nodes[0]!,
      size: { width: 240.5, height: 120 },
    };
    const result = validateSaveDiagramInput(bodyWith(sized));
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.nodes[0]?.size).toEqual({ width: 240.5, height: 120 });
    expect(Object.keys(result.value.nodes[0]!).sort()).toEqual([
      "colorToken",
      "id",
      "label",
      "position",
      "shape",
      "size",
      "type",
    ]);
  });

  test("rejects invalid and out-of-bounds node sizes", () => {
    const base = validDocument().nodes[0]!;
    const sizes: unknown[] = [
      null,
      "160x56",
      {},
      { width: DIAGRAM_NODE_MIN_WIDTH - 1, height: 56 },
      { width: 160, height: DIAGRAM_NODE_MIN_HEIGHT - 1 },
      { width: DIAGRAM_NODE_MAX_WIDTH + 1, height: 56 },
      { width: 160, height: DIAGRAM_NODE_MAX_HEIGHT + 1 },
      { width: Number.POSITIVE_INFINITY, height: 56 },
      { width: 160, height: Number.NaN },
      { width: "160", height: 56 },
      { width: 160 },
      { width: 160, height: 56, depth: 10 },
    ];
    for (const size of sizes) {
      expectFieldUnder(
        "document.nodes[0].size",
        bodyWith({
          ...validDocument(),
          nodes: [{ ...base, size }],
          edges: [],
        }),
      );
    }
    expect(
      validateSaveDiagramInput(
        bodyWith({
          ...validDocument(),
          nodes: [
            {
              ...base,
              size: {
                width: DIAGRAM_NODE_MIN_WIDTH,
                height: DIAGRAM_NODE_MIN_HEIGHT,
              },
            },
          ],
          edges: [],
        }),
      ).ok,
    ).toBe(true);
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
        nodes: [{ ...shapeBase, shape: "hexagon" }],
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

  test("accepts Diamond, Parallelogram and bounded rounding on rounded shapes", () => {
    for (const shape of ["rectangle", "diamond", "parallelogram"]) {
      for (const cornerRounding of [0, 1, 50, 100]) {
        const document = validDocument();
        document.nodes = [
          {
            id: "n-shape",
            type: "shape",
            shape: shape as "diamond",
            position: { x: 0, y: 0 },
            label: "S",
            cornerRounding,
          },
        ];
        document.edges = [];
        const result = validateSaveDiagramInput(bodyWith(document));
        expect(result).toEqual({ ok: true, value: document });
      }
    }
    expect(
      parseDiagramOperation({
        opId: "round-diamond",
        kind: "node.patch",
        payload: { id: "node-1", changes: { cornerRounding: 65 } },
      }),
    ).toEqual({
      opId: "round-diamond",
      kind: "node.patch",
      payload: { id: "node-1", changes: { cornerRounding: 65 } },
    });
    expect(
      parseDiagramOperation({
        opId: "clear-round",
        kind: "node.patch",
        payload: { id: "node-1", changes: { cornerRounding: null } },
      }),
    ).toEqual({
      opId: "clear-round",
      kind: "node.patch",
      payload: { id: "node-1", changes: { cornerRounding: null } },
    });
  });

  test("rejects out-of-range rounding and rounding on Ellipse or non-shapes", () => {
    const base = validDocument().nodes[0]!;
    for (const cornerRounding of [-1, 101, 1.5, Number.NaN, "50", null]) {
      expectFieldUnder(
        "document.nodes[0].cornerRounding",
        bodyWith({
          ...validDocument(),
          nodes: [{ ...base, cornerRounding }],
          edges: [],
        }),
      );
    }
    for (const cornerRounding of [-1, 101, 1.5, Number.NaN, "50"]) {
      expect(() =>
        parseDiagramOperation({
          opId: "bad-round",
          kind: "node.patch",
          payload: { id: "node-1", changes: { cornerRounding } },
        }),
      ).toThrow();
    }
    expectFieldUnder(
      "document.nodes[0].cornerRounding",
      bodyWith({
        ...validDocument(),
        nodes: [{ ...base, shape: "ellipse", cornerRounding: 20 }],
        edges: [],
      }),
    );
    expectFieldUnder(
      "document.nodes[0].cornerRounding",
      bodyWith({
        ...validDocument(),
        nodes: [{ ...base, type: "router", cornerRounding: 20 }],
        edges: [],
      }),
    );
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

describe("edge arrowhead validation", () => {
  test("accepts bounded arrowheads in saves, edge creates and edge patches", () => {
    const saved = validDocument({
      edges: [
        {
          id: "edge-1",
          source: "node-1",
          target: "node-2",
          label: "Yes",
          colorToken: "accent",
          startArrowhead: "arrow",
          endArrowhead: "none",
        },
      ],
    });
    const saveResult = validateSaveDiagramInput(bodyWith(saved));
    expect(saveResult.ok).toBe(true);
    if (saveResult.ok) {
      expect(saveResult.value.edges).toEqual(saved.edges);
    }

    expect(
      parseDiagramOperation({
        opId: "edge-create",
        kind: "edge.create",
        payload: {
          edge: {
            id: "edge-3",
            source: "node-1",
            target: "node-2",
            startArrowhead: "arrow",
            endArrowhead: "arrow",
          },
        },
      }),
    ).toMatchObject({
      kind: "edge.create",
      payload: {
        edge: {
          id: "edge-3",
          startArrowhead: "arrow",
          endArrowhead: "arrow",
        },
      },
    });
    expect(
      parseDiagramOperation({
        opId: "edge-end",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { endArrowhead: "arrow" } },
      }),
    ).toMatchObject({
      kind: "edge.patch",
      payload: { id: "edge-1", changes: { endArrowhead: "arrow" } },
    });
    expect(
      parseDiagramOperation({
        opId: "edge-clear",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { startArrowhead: null } },
      }),
    ).toMatchObject({
      kind: "edge.patch",
      payload: { id: "edge-1", changes: { startArrowhead: null } },
    });
    expect(
      parseDiagramOperation({
        opId: "edge-label-and-arrow",
        kind: "edge.patch",
        payload: {
          id: "edge-1",
          changes: { label: null, endArrowhead: "arrow" },
        },
      }),
    ).toMatchObject({
      kind: "edge.patch",
      payload: {
        id: "edge-1",
        changes: { label: null, endArrowhead: "arrow" },
      },
    });
  });

  test("rejects invalid arrowheads in saves, creates and patches", () => {
    const baseEdge = validDocument().edges[0]!;
    for (const arrowhead of ["triangle", "", null, 1, true]) {
      expectFieldUnder(
        "document.edges[0].startArrowhead",
        bodyWith({
          ...validDocument(),
          edges: [{ ...baseEdge, startArrowhead: arrowhead }],
        }),
      );
      expectFieldUnder(
        "document.edges[0].endArrowhead",
        bodyWith({
          ...validDocument(),
          edges: [{ ...baseEdge, endArrowhead: arrowhead }],
        }),
      );
    }
    for (const operation of [
      {
        opId: "bad-create",
        kind: "edge.create",
        payload: {
          edge: {
            id: "edge-3",
            source: "node-1",
            target: "node-2",
            endArrowhead: "triangle",
          },
        },
      },
      {
        opId: "bad-patch",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { startArrowhead: "triangle" } },
      },
      {
        opId: "wrong-kind",
        kind: "node.patch",
        payload: { id: "node-1", changes: { endArrowhead: "arrow" } },
      },
      {
        opId: "wrong-field",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { shape: "ellipse" } },
      },
    ]) {
      expect(() => parseDiagramOperation(operation)).toThrow();
    }
  });

  test("accepts bounded bend points in saves, edge creates, patches and explicit clear", () => {
    const points = [
      { x: -12.5, y: 0 },
      { x: 1_000_000, y: -1 },
    ];
    const saved = validDocument({
      edges: [
        {
          id: "edge-1",
          source: "node-1",
          target: "node-2",
          label: "Yes",
          colorToken: "accent",
          sourceSide: "left",
          targetSide: "left",
          startArrowhead: "arrow",
          endArrowhead: "arrow",
          bendPoints: points,
        },
      ],
    });
    const saveResult = validateSaveDiagramInput(bodyWith(saved));
    expect(saveResult.ok).toBe(true);
    if (saveResult.ok) {
      expect(saveResult.value.edges).toEqual(saved.edges);
    }
    expect(
      parseDiagramOperation({
        opId: "edge-create",
        kind: "edge.create",
        payload: {
          edge: {
            id: "edge-3",
            source: "node-1",
            target: "node-2",
            bendPoints: points,
          },
        },
      }),
    ).toMatchObject({
      kind: "edge.create",
      payload: { edge: { id: "edge-3", bendPoints: points } },
    });
    expect(
      parseDiagramOperation({
        opId: "edge-route",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { bendPoints: points } },
      }),
    ).toMatchObject({
      kind: "edge.patch",
      payload: { id: "edge-1", changes: { bendPoints: points } },
    });
    expect(
      parseDiagramOperation({
        opId: "edge-route-clear",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { bendPoints: null } },
      }),
    ).toMatchObject({
      kind: "edge.patch",
      payload: { id: "edge-1", changes: { bendPoints: null } },
    });
    const maxPoints = Array.from(
      { length: DIAGRAM_MAX_BEND_POINTS },
      (_, index) => ({ x: index, y: -(index + 1) }),
    );
    expect(
      parseDiagramOperation({
        opId: "edge-route-max",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { bendPoints: maxPoints } },
      }),
    ).toMatchObject({ payload: { changes: { bendPoints: maxPoints } } });
  });

  test("rejects invalid or excessive bend points in saves, creates and patches", () => {
    const baseEdge = validDocument().edges[0]!;
    const tooMany = Array.from(
      { length: DIAGRAM_MAX_BEND_POINTS + 1 },
      (_, index) => ({ x: index, y: 0 }),
    );
    for (const bendPoints of [
      [],
      null,
      "route",
      [{ x: Number.NaN, y: 0 }],
      [{ x: 0, y: Number.POSITIVE_INFINITY }],
      [{ x: 1_000_001, y: 0 }],
      [{ x: 0, y: -1_000_001 }],
      [{ x: "0", y: 0 }],
      [{ x: 0 }],
      [{ x: 0, y: 0, extra: true }],
      tooMany,
    ]) {
      expectFieldUnder(
        "document.edges[0].bendPoints",
        bodyWith({
          ...validDocument(),
          edges: [{ ...baseEdge, bendPoints }],
        }),
      );
      if (bendPoints !== null) {
        expect(() =>
          parseDiagramOperation({
            opId: "bad-patch",
            kind: "edge.patch",
            payload: { id: "edge-1", changes: { bendPoints } },
          }),
        ).toThrow();
      }
    }
    for (const operation of [
      {
        opId: "bad-create",
        kind: "edge.create",
        payload: {
          edge: {
            id: "edge-3",
            source: "node-1",
            target: "node-2",
            bendPoints: [{ x: 0, y: 0 }],
            extra: true,
          },
        },
      },
      {
        opId: "empty-patch",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { bendPoints: [] } },
      },
      {
        opId: "odd-patch",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { bendPoints: [{ x: 0 }] } },
      },
      {
        opId: "wrong-kind",
        kind: "node.patch",
        payload: { id: "node-1", changes: { bendPoints: [{ x: 0, y: 0 }] } },
      },
    ]) {
      expect(() => parseDiagramOperation(operation)).toThrow();
    }
    const result = validateSaveDiagramInput(
      bodyWith({
        ...validDocument(),
        edges: [{ ...baseEdge, bendPoints: tooMany }],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors["document.edges[0].bendPoints"]).toBe(
        `Bend points can contain at most ${DIAGRAM_MAX_BEND_POINTS} points.`,
      );
    }
  });
});

describe("geometry operation validation", () => {
  test("accepts size-only and atomic position-plus-size patches", () => {
    expect(
      parseDiagramOperation({
        opId: "resize-size",
        kind: "node.patch",
        payload: {
          id: "node-1",
          changes: { size: { width: 240, height: 96 } },
        },
      }),
    ).toEqual({
      opId: "resize-size",
      kind: "node.patch",
      payload: {
        id: "node-1",
        changes: { size: { width: 240, height: 96 } },
      },
    });
    expect(
      parseDiagramOperation({
        opId: "resize-corner",
        kind: "node.patch",
        payload: {
          id: "node-1",
          changes: {
            position: { x: 40, y: -20 },
            size: { width: 240, height: 96 },
          },
        },
      }),
    ).toEqual({
      opId: "resize-corner",
      kind: "node.patch",
      payload: {
        id: "node-1",
        changes: {
          position: { x: 40, y: -20 },
          size: { width: 240, height: 96 },
        },
      },
    });
  });

  test("rejects invalid geometry changes and keeps label patches valid", () => {
    const cases: unknown[] = [
      { size: { width: DIAGRAM_NODE_MIN_WIDTH - 1, height: 56 } },
      { size: { width: 160, height: DIAGRAM_NODE_MAX_HEIGHT + 1 } },
      { size: { width: Number.NaN, height: 56 } },
      { size: { width: 160, height: 56, extra: true } },
      { position: { x: DIAGRAM_COORDINATE_LIMIT + 1, y: 0 } },
      { position: { x: 0, y: 0, z: 0 } },
      { position: null },
      { label: "Ok", size: null },
    ];
    for (const changes of cases) {
      expect(() =>
        parseDiagramOperation({
          opId: "bad-geometry",
          kind: "node.patch",
          payload: { id: "node-1", changes },
        }),
      ).toThrow();
    }
    expect(
      parseDiagramOperation({
        opId: "rename",
        kind: "node.patch",
        payload: { id: "node-1", changes: { label: "Renamed" } },
      }),
    ).toEqual({
      opId: "rename",
      kind: "node.patch",
      payload: { id: "node-1", changes: { label: "Renamed" } },
    });
  });
});

describe("custom node color validation", () => {
  test("accepts canonical node colors in saves and node patches and keeps presets", () => {
    const document = validDocument();
    document.nodes[0] = { ...document.nodes[0]!, colorToken: "#12A4D9" };
    const saved = validateSaveDiagramInput(bodyWith(document));
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.value.nodes[0]?.colorToken).toBe("#12A4D9");
    }
    expect(
      parseDiagramOperation({
        opId: "custom-color",
        kind: "node.patch",
        payload: {
          id: "node-1",
          changes: { colorToken: "#12A4D9" },
        },
      }),
    ).toEqual({
      opId: "custom-color",
      kind: "node.patch",
      payload: { id: "node-1", changes: { colorToken: "#12A4D9" } },
    });
    expect(
      parseDiagramOperation({
        opId: "clear-color",
        kind: "node.patch",
        payload: { id: "node-1", changes: { colorToken: null } },
      }),
    ).toEqual({
      opId: "clear-color",
      kind: "node.patch",
      payload: { id: "node-1", changes: { colorToken: null } },
    });
    expect(
      parseDiagramOperation({
        opId: "preset-color",
        kind: "node.patch",
        payload: { id: "node-1", changes: { colorToken: "accent" } },
      }),
    ).toEqual({
      opId: "preset-color",
      kind: "node.patch",
      payload: { id: "node-1", changes: { colorToken: "accent" } },
    });
  });

  test("rejects non-canonical node colors and custom edge colors", () => {
    const base = validDocument().nodes[0]!;
    for (const colorToken of ["#12a4d9", "#12A4D", "#12A4D9FF", "Red", "123"]) {
      expectFieldUnder(
        "document.nodes[0].colorToken",
        bodyWith({
          ...validDocument(),
          nodes: [{ ...base, colorToken }],
          edges: [],
        }),
      );
      expect(() =>
        parseDiagramOperation({
          opId: "bad-color",
          kind: "node.patch",
          payload: { id: "node-1", changes: { colorToken } },
        }),
      ).toThrow();
    }
    expectFieldUnder(
      "document.edges[0].colorToken",
      bodyWith({
        ...validDocument(),
        edges: [
          {
            id: "edge-1",
            source: "node-1",
            target: "node-2",
            colorToken: "#12A4D9",
          },
        ],
      }),
    );
    expect(() =>
      parseDiagramOperation({
        opId: "edge-custom",
        kind: "edge.patch",
        payload: { id: "edge-1", changes: { colorToken: "#12A4D9" } },
      }),
    ).toThrow();
    expect(
      parseDiagramOperation({
        opId: "node-create-ok",
        kind: "node.create",
        payload: {
          node: {
            id: "node-new",
            type: "router",
            position: { x: 0, y: 0 },
            label: "",
            colorToken: "#12A4D9",
          },
        },
      }),
    ).toMatchObject({ kind: "node.create" });
    expect(() =>
      parseDiagramOperation({
        opId: "edge-create-custom",
        kind: "edge.create",
        payload: {
          edge: {
            id: "edge-new",
            source: "node-1",
            target: "node-2",
            colorToken: "#12A4D9",
          },
        },
      }),
    ).toThrow();
  });
});

describe("Client and Load balancer node identities", () => {
  test("accepts both identities in full saves, node creation and label patches", () => {
    const document = validDocument();
    document.nodes = [
      {
        id: "n-client",
        type: "client",
        position: { x: 0, y: 0 },
        label: "Client",
        size: { width: 200, height: 80 },
      },
      {
        id: "n-lb",
        type: "load-balancer",
        position: { x: 220, y: 0 },
        label: "Load balancer",
        colorToken: "#12A4D9",
      },
      {
        id: "n-server",
        type: "server",
        position: { x: 440, y: 0 },
        label: "Old checkout",
      },
    ];
    document.edges = [
      { id: "e-client-lb", source: "n-client", target: "n-lb" },
      { id: "e-lb-server", source: "n-lb", target: "n-server" },
    ];
    const saved = validateSaveDiagramInput(bodyWith(document));
    expect(saved).toEqual({ ok: true, value: document });

    for (const node of document.nodes.slice(0, 2)) {
      expect(
        parseDiagramOperation({
          opId: "create-new-type",
          kind: "node.create",
          payload: { node },
        }),
      ).toEqual({
        opId: "create-new-type",
        kind: "node.create",
        payload: { node },
      });
    }
    expect(
      parseDiagramOperation({
        opId: "rename-client",
        kind: "node.patch",
        payload: { id: "n-client", changes: { label: "Returning buyer" } },
      }),
    ).toEqual({
      opId: "rename-client",
      kind: "node.patch",
      payload: { id: "n-client", changes: { label: "Returning buyer" } },
    });
  });

  test("keeps unknown, wrong-case and type-changing identities rejected", () => {
    const base = validDocument().nodes[0]!;
    for (const type of [
      "Client",
      "Load balancer",
      "loadbalancer",
      "load_balancer",
      "client-node",
      "uml-component",
    ]) {
      expectFieldUnder(
        "document.nodes[0].type",
        bodyWith({
          ...validDocument(),
          nodes: [{ ...base, type }],
          edges: [],
        }),
      );
      expect(() =>
        parseDiagramOperation({
          opId: "bad-create",
          kind: "node.create",
          payload: {
            node: { id: "n-x", type, position: { x: 0, y: 0 }, label: "X" },
          },
        }),
      ).toThrow();
    }
    expect(() =>
      parseDiagramOperation({
        opId: "change-type",
        kind: "node.patch",
        payload: { id: "n-client", changes: { type: "server" } },
      }),
    ).toThrow();
  });
});

describe("UML Component node identity", () => {
  test("accepts a Component in full saves, node creation and label patches", () => {
    const document = validDocument();
    document.nodes = [
      {
        id: "n-component",
        type: "component",
        position: { x: 0, y: 0 },
        label: "Component",
        size: { width: 200, height: 80 },
      },
      {
        id: "n-database",
        type: "database",
        position: { x: 220, y: 0 },
        label: "PostgreSQL",
        colorToken: "#12A4D9",
      },
    ];
    document.edges = [
      {
        id: "e-component-db",
        source: "n-component",
        target: "n-database",
        label: "SQL",
      },
    ];
    const saved = validateSaveDiagramInput(bodyWith(document));
    expect(saved).toEqual({ ok: true, value: document });

    expect(
      parseDiagramOperation({
        opId: "create-component",
        kind: "node.create",
        payload: { node: document.nodes[0] },
      }),
    ).toEqual({
      opId: "create-component",
      kind: "node.create",
      payload: { node: document.nodes[0] },
    });
    expect(
      parseDiagramOperation({
        opId: "rename-component",
        kind: "node.patch",
        payload: { id: "n-component", changes: { label: "Checkout service" } },
      }),
    ).toEqual({
      opId: "rename-component",
      kind: "node.patch",
      payload: { id: "n-component", changes: { label: "Checkout service" } },
    });
  });

  test("keeps unknown, wrong-case and near-match Component variants rejected", () => {
    const base = validDocument().nodes[0]!;
    for (const type of [
      "Component",
      "uml-component",
      "components",
      "component-diagram",
      "uml",
    ]) {
      expectFieldUnder(
        "document.nodes[0].type",
        bodyWith({
          ...validDocument(),
          nodes: [{ ...base, type }],
          edges: [],
        }),
      );
      expect(() =>
        parseDiagramOperation({
          opId: "bad-create",
          kind: "node.create",
          payload: {
            node: { id: "n-x", type, position: { x: 0, y: 0 }, label: "X" },
          },
        }),
      ).toThrow();
    }
    expect(() =>
      parseDiagramOperation({
        opId: "change-type",
        kind: "node.patch",
        payload: { id: "n-component", changes: { type: "server" } },
      }),
    ).toThrow();
  });
});

describe("Queue and Worker node identities", () => {
  test("accepts both identities in full saves, node creation and label patches", () => {
    const document = validDocument();
    document.nodes = [
      {
        id: "n-api",
        type: "api-service",
        position: { x: 0, y: 0 },
        label: "Orders API",
      },
      {
        id: "n-queue",
        type: "queue",
        position: { x: 200, y: 0 },
        label: "Order jobs",
        size: { width: 200, height: 80 },
      },
      {
        id: "n-worker",
        type: "worker",
        position: { x: 400, y: 0 },
        label: "Order processor",
        colorToken: "#12A4D9",
      },
      {
        id: "n-database",
        type: "database",
        position: { x: 600, y: 0 },
        label: "Orders DB",
      },
    ];
    document.edges = [
      {
        id: "e-api-queue",
        source: "n-api",
        target: "n-queue",
        label: "Enqueue job",
        endArrowhead: "arrow",
      },
      {
        id: "e-queue-worker",
        source: "n-queue",
        target: "n-worker",
        label: "Deliver job",
        endArrowhead: "arrow",
      },
      {
        id: "e-worker-db",
        source: "n-worker",
        target: "n-database",
        label: "Write order record",
        endArrowhead: "arrow",
      },
    ];
    const saved = validateSaveDiagramInput(bodyWith(document));
    expect(saved).toEqual({ ok: true, value: document });

    for (const node of document.nodes.slice(1, 3)) {
      expect(
        parseDiagramOperation({
          opId: "create-async-type",
          kind: "node.create",
          payload: { node },
        }),
      ).toEqual({
        opId: "create-async-type",
        kind: "node.create",
        payload: { node },
      });
    }
    expect(
      parseDiagramOperation({
        opId: "rename-queue",
        kind: "node.patch",
        payload: { id: "n-queue", changes: { label: "Pending jobs" } },
      }),
    ).toEqual({
      opId: "rename-queue",
      kind: "node.patch",
      payload: { id: "n-queue", changes: { label: "Pending jobs" } },
    });
    expect(
      parseDiagramOperation({
        opId: "rename-worker",
        kind: "node.patch",
        payload: { id: "n-worker", changes: { label: "Background worker" } },
      }),
    ).toEqual({
      opId: "rename-worker",
      kind: "node.patch",
      payload: { id: "n-worker", changes: { label: "Background worker" } },
    });
  });

  test("keeps unknown, wrong-case and near-match Queue and Worker variants rejected", () => {
    const base = validDocument().nodes[0]!;
    for (const type of [
      "Queue",
      "Worker",
      "queues",
      "workers",
      "message-queue",
      "job-queue",
      "queue-node",
      "worker-node",
      "job-worker",
      "background-worker",
    ]) {
      expectFieldUnder(
        "document.nodes[0].type",
        bodyWith({
          ...validDocument(),
          nodes: [{ ...base, type }],
          edges: [],
        }),
      );
      expect(() =>
        parseDiagramOperation({
          opId: "bad-async-create",
          kind: "node.create",
          payload: {
            node: { id: "n-x", type, position: { x: 0, y: 0 }, label: "X" },
          },
        }),
      ).toThrow();
    }
    expect(() =>
      parseDiagramOperation({
        opId: "change-type",
        kind: "node.patch",
        payload: { id: "n-queue", changes: { type: "queue" } },
      }),
    ).toThrow();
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
    expect(DIAGRAM_MAX_BEND_POINTS).toBe(diagramLimits.maxBendPoints);
    expect(DIAGRAM_NODE_DEFAULT_WIDTH).toBe(diagramLimits.nodeDefaultWidth);
    expect(DIAGRAM_NODE_DEFAULT_HEIGHT).toBe(diagramLimits.nodeDefaultHeight);
    expect(DIAGRAM_NODE_MIN_WIDTH).toBe(diagramLimits.nodeMinWidth);
    expect(DIAGRAM_NODE_MIN_HEIGHT).toBe(diagramLimits.nodeMinHeight);
    expect(DIAGRAM_NODE_MAX_WIDTH).toBe(diagramLimits.nodeMaxWidth);
    expect(DIAGRAM_NODE_MAX_HEIGHT).toBe(diagramLimits.nodeMaxHeight);
    expect(DIAGRAM_CORNER_ROUNDING_MIN).toBe(diagramLimits.cornerRoundingMin);
    expect(DIAGRAM_CORNER_ROUNDING_MAX).toBe(diagramLimits.cornerRoundingMax);
    expect(DIAGRAM_MAX_EXPECTED_VERSION).toBe(diagramLimits.maxExpectedVersion);
  });
});
