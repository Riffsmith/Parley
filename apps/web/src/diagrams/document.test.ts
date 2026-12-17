import { describe, expect, test } from "vitest";
import { diagramLimits, type DiagramDocument } from "@parley/shared";
import {
  createEdgeId,
  createNodeId,
  documentValidationMessage,
  documentsEqual,
  removeElements,
  toDocument,
  toFlow,
  type ParleyEdge,
  type ParleyNode,
} from "./document.ts";

const STORED_DOCUMENT: DiagramDocument = {
  schemaVersion: 1,
  version: 7,
  nodes: [
    {
      id: "node-router",
      type: "router",
      position: { x: 40, y: 60 },
      label: "Core router",
      colorToken: "accent",
    },
    {
      id: "node-shape",
      type: "shape",
      position: { x: 260.5, y: -12 },
      label: "Checkout zone",
      shape: "ellipse",
      colorToken: "warning",
    },
    {
      id: "node-text",
      type: "text",
      position: { x: 0, y: 0 },
      label: "Traffic enters here",
    },
  ],
  edges: [
    {
      id: "edge-main",
      source: "node-router",
      target: "node-shape",
      label: "HTTPS",
      colorToken: "success",
    },
    {
      id: "edge-self",
      source: "node-router",
      target: "node-router",
      label: "loopback",
    },
  ],
};

describe("diagram document adapter", () => {
  test("round-trips a nonempty stored diagram without changing IDs or supported fields", () => {
    const flow = toFlow(STORED_DOCUMENT);
    const roundTripped = toDocument(
      flow.nodes,
      flow.edges,
      STORED_DOCUMENT.version,
    );

    expect(roundTripped).toEqual(STORED_DOCUMENT);
    expect(roundTripped.nodes.map((node) => node.id)).toEqual([
      "node-router",
      "node-shape",
      "node-text",
    ]);
    expect(roundTripped.edges).toEqual(STORED_DOCUMENT.edges);
    expect(roundTripped.edges[1]).toMatchObject({
      id: "edge-self",
      source: "node-router",
      target: "node-router",
      label: "loopback",
    });
  });

  test("keeps IDs stable through drag positions and repeated serialization", () => {
    const flow = toFlow(STORED_DOCUMENT);
    const dragged: ParleyNode[] = flow.nodes.map((node) =>
      node.id === "node-router"
        ? { ...node, position: { x: 900, y: -240 } }
        : node,
    );

    const first = toDocument(dragged, flow.edges, 7);
    const second = toDocument(dragged, flow.edges, 7);

    expect(first.nodes.map((node) => node.id)).toEqual(
      STORED_DOCUMENT.nodes.map((node) => node.id),
    );
    expect(first.nodes[0]?.position).toEqual({ x: 900, y: -240 });
    expect(second).toEqual(first);
    expect(documentsEqual(first, second)).toBe(true);
  });

  test("excludes React Flow selection, dimensions and drag state from the document", () => {
    const flow = toFlow(STORED_DOCUMENT);
    const uiNodes: ParleyNode[] = flow.nodes.map((node) => ({
      ...node,
      selected: true,
      width: 220,
      height: 96,
      dragging: true,
    }));
    const uiEdges: ParleyEdge[] = flow.edges.map((edge) => ({
      ...edge,
      selected: true,
    }));

    const document = toDocument(uiNodes, uiEdges, 7);
    const serialized = JSON.stringify(document);

    expect(serialized).not.toContain("selected");
    expect(serialized).not.toContain("width");
    expect(serialized).not.toContain("height");
    expect(serialized).not.toContain("dragging");
    expect(document).toEqual(STORED_DOCUMENT);
  });

  test("ignores object key order when checking for unsaved changes", () => {
    const reordered: DiagramDocument = {
      ...STORED_DOCUMENT,
      nodes: STORED_DOCUMENT.nodes.map((node) => ({
        position: node.position,
        label: node.label,
        type: node.type,
        id: node.id,
        ...(node.shape !== undefined ? { shape: node.shape } : {}),
        ...(node.colorToken !== undefined
          ? { colorToken: node.colorToken }
          : {}),
      })),
    };

    expect(documentsEqual(STORED_DOCUMENT, reordered)).toBe(true);
    expect(
      documentsEqual(STORED_DOCUMENT, {
        ...STORED_DOCUMENT,
        version: STORED_DOCUMENT.version + 1,
      }),
    ).toBe(false);
  });

  test("drops an edge whose node endpoint was deleted", () => {
    const flow = toFlow(STORED_DOCUMENT);
    const remainingNodes = flow.nodes.filter(
      (node) => node.id !== "node-shape",
    );
    const document = toDocument(remainingNodes, flow.edges, 7);

    expect(document.nodes.map((node) => node.id)).toEqual([
      "node-router",
      "node-text",
    ]);
    expect(document.edges.map((edge) => edge.id)).toEqual(["edge-self"]);
  });

  test("removes selected nodes, selected edges and all incident edges", () => {
    const flow = toFlow(STORED_DOCUMENT);
    const result = removeElements(
      flow.nodes,
      flow.edges,
      new Set(["node-router"]),
      new Set(["edge-main"]),
    );

    expect(result.nodes.map((node) => node.id)).toEqual([
      "node-shape",
      "node-text",
    ]);
    // Both edges touch the removed router: the selected edge and the self-loop.
    expect(result.edges).toEqual([]);
  });

  test("generates unique, bounded, non-recycled node and edge IDs", () => {
    const nodeIds = new Set<string>();
    const edgeIds = new Set<string>();

    for (let index = 0; index < 100; index += 1) {
      nodeIds.add(createNodeId());
      edgeIds.add(createEdgeId());
    }

    expect(nodeIds.size).toBe(100);
    expect(edgeIds.size).toBe(100);
    for (const id of [...nodeIds, ...edgeIds]) {
      expect(id.length).toBeLessThanOrEqual(128);
    }
    expect([...nodeIds][0]).toMatch(/^node-/);
    expect([...edgeIds][0]).toMatch(/^edge-/);
  });

  test("accepts a valid stored document and reports the shared limit breaches", () => {
    expect(documentValidationMessage(STORED_DOCUMENT)).toBeNull();

    const tooManyNodes: DiagramDocument = {
      ...STORED_DOCUMENT,
      nodes: Array.from({ length: 501 }, (_, index) => ({
        id: `node-${index}`,
        type: "text" as const,
        position: { x: 0, y: 0 },
        label: "",
      })),
      edges: [],
    };
    expect(documentValidationMessage(tooManyNodes)).toBe(
      "A diagram can contain at most 500 nodes.",
    );

    const danglingEdge: DiagramDocument = {
      ...STORED_DOCUMENT,
      edges: [
        {
          id: "edge-dangling",
          source: "node-router",
          target: "missing-node",
        },
      ],
    };
    expect(documentValidationMessage(danglingEdge)).toBe(
      "Every edge must connect two nodes in this diagram.",
    );

    const outOfRange: DiagramDocument = {
      ...STORED_DOCUMENT,
      nodes: [
        {
          id: "node-far",
          type: "text",
          position: { x: 1_000_001, y: 0 },
          label: "Far",
        },
      ],
      edges: [],
    };
    expect(documentValidationMessage(outOfRange)).toBe(
      "Node positions must stay between -1000000 and 1000000.",
    );
  });

  test("keeps legacy nodes without size on their default box", () => {
    const flow = toFlow(STORED_DOCUMENT);
    for (const node of flow.nodes) {
      expect(node.data.size).toBeUndefined();
      expect(node.width).toBeUndefined();
      expect(node.height).toBeUndefined();
    }
    expect(documentValidationMessage(STORED_DOCUMENT)).toBeNull();
    expect(toDocument(flow.nodes, flow.edges, 7)).toEqual(STORED_DOCUMENT);
  });

  test("round-trips canonical node size and ignores measured or resizing state", () => {
    const sized: DiagramDocument = {
      ...STORED_DOCUMENT,
      nodes: [
        { ...STORED_DOCUMENT.nodes[0]!, size: { width: 260, height: 110 } },
        ...STORED_DOCUMENT.nodes.slice(1),
      ],
    };
    const flow = toFlow(sized);
    expect(flow.nodes[0]?.data.size).toEqual({ width: 260, height: 110 });
    expect(flow.nodes[0]?.width).toBe(260);
    expect(flow.nodes[0]?.height).toBe(110);
    const uiNodes: ParleyNode[] = flow.nodes.map((node, index) =>
      index === 0
        ? {
            ...node,
            width: 999,
            height: 999,
            measured: { width: 999, height: 999 },
            resizing: true,
            selected: true,
          }
        : node,
    );
    expect(toDocument(uiNodes, flow.edges, 7)).toEqual(sized);
    expect(documentValidationMessage(sized)).toBeNull();
    expect(toDocument(toFlow(sized).nodes, flow.edges, 7)).toEqual(sized);
  });

  test("rejects node sizes outside the shared bounds", () => {
    const base = STORED_DOCUMENT.nodes[0]!;
    const message = `Node sizes must be between ${diagramLimits.nodeMinWidth}×${diagramLimits.nodeMinHeight} and ${diagramLimits.nodeMaxWidth}×${diagramLimits.nodeMaxHeight}.`;
    const invalidSizes = [
      { width: diagramLimits.nodeMinWidth - 1, height: 56 },
      { width: 160, height: diagramLimits.nodeMinHeight - 1 },
      { width: diagramLimits.nodeMaxWidth + 1, height: 56 },
      { width: 160, height: diagramLimits.nodeMaxHeight + 1 },
      { width: Number.NaN, height: 56 },
    ];
    for (const size of invalidSizes) {
      expect(
        documentValidationMessage({
          ...STORED_DOCUMENT,
          nodes: [{ ...base, size }],
          edges: [],
        }),
      ).toBe(message);
    }
  });
});
