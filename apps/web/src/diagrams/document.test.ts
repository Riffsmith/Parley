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
import { stencils } from "./stencils.ts";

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

  test("round-trips Client and Load balancer identities and keeps type after a label change", () => {
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 4,
      nodes: [
        {
          id: "n-client",
          type: "client",
          position: { x: 0, y: 20 },
          label: "Shopper",
          colorToken: "accent",
          size: { width: 200, height: 80 },
        },
        {
          id: "n-balancer",
          type: "load-balancer",
          position: { x: 220, y: 20 },
          label: "Load balancer",
        },
        {
          id: "n-server",
          type: "server",
          position: { x: 440, y: 20 },
          label: "Old checkout",
        },
      ],
      edges: [
        { id: "e-client-lb", source: "n-client", target: "n-balancer" },
        { id: "e-lb-server", source: "n-balancer", target: "n-server" },
      ],
    };
    expect(documentValidationMessage(document)).toBeNull();
    const flow = toFlow(document);
    expect(flow.nodes.map((node) => node.data.nodeType)).toEqual([
      "client",
      "load-balancer",
      "server",
    ]);
    expect(flow.nodes[0]?.data.shape).toBeUndefined();
    expect(toDocument(flow.nodes, flow.edges, 4)).toEqual(document);

    const renamed = toDocument(
      flow.nodes.map((node) =>
        node.id === "n-client"
          ? { ...node, data: { ...node.data, label: "Returning buyer" } }
          : node,
      ),
      flow.edges,
      4,
    );
    expect(renamed.nodes[0]).toEqual({
      ...document.nodes[0],
      label: "Returning buyer",
    });
    expect(renamed.nodes[0]?.type).toBe("client");
    expect(renamed.nodes[1]?.type).toBe("load-balancer");
    expect(renamed.edges).toEqual(document.edges);
    expect(documentValidationMessage(renamed)).toBeNull();
  });

  test("opens legacy documents with every original type unchanged", () => {
    const legacy: DiagramDocument = {
      schemaVersion: 1,
      version: 9,
      nodes: [
        {
          id: "n-shape",
          type: "shape",
          shape: "rectangle",
          position: { x: 0, y: 0 },
          label: "Box",
        },
        { id: "n-text", type: "text", position: { x: 1, y: 1 }, label: "Note" },
        {
          id: "n-router",
          type: "router",
          position: { x: 2, y: 2 },
          label: "R",
        },
        {
          id: "n-switch",
          type: "switch",
          position: { x: 3, y: 3 },
          label: "S",
        },
        {
          id: "n-firewall",
          type: "firewall",
          position: { x: 4, y: 4 },
          label: "F",
        },
        {
          id: "n-server",
          type: "server",
          position: { x: 5, y: 5 },
          label: "Old placeholder",
        },
        {
          id: "n-database",
          type: "database",
          position: { x: 6, y: 6 },
          label: "DB",
        },
        {
          id: "n-api",
          type: "api-service",
          position: { x: 7, y: 7 },
          label: "API",
        },
      ],
      edges: [
        { id: "e-1", source: "n-router", target: "n-switch", label: "uplink" },
      ],
    };
    expect(documentValidationMessage(legacy)).toBeNull();
    const flow = toFlow(legacy);
    expect(toDocument(flow.nodes, flow.edges, 9)).toEqual(legacy);
  });

  test("strictly rejects unknown and near-match node types", () => {
    const stored = STORED_DOCUMENT.nodes[0]!;
    for (const type of [
      "Client",
      "Load balancer",
      "loadbalancer",
      "load_balancer",
      "client-endpoint",
      "uml-component",
    ]) {
      const invalid: DiagramDocument = {
        ...STORED_DOCUMENT,
        nodes: [{ ...stored, type: type as never }],
        edges: [],
      };
      expect(documentValidationMessage(invalid)).toBe(
        "This diagram contains an unsupported node type.",
      );
    }
  });

  test("round-trips a Component identity and keeps type and badge after a label change", () => {
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 4,
      nodes: [
        {
          id: "n-component",
          type: "component",
          position: { x: 0, y: 20 },
          label: "Component",
          colorToken: "accent",
          size: { width: 200, height: 80 },
        },
        {
          id: "n-database",
          type: "database",
          position: { x: 220, y: 20 },
          label: "PostgreSQL",
        },
      ],
      edges: [
        {
          id: "e-component-db",
          source: "n-component",
          target: "n-database",
          label: "SQL",
        },
      ],
    };
    expect(documentValidationMessage(document)).toBeNull();
    const flow = toFlow(document);
    expect(flow.nodes.map((node) => node.data.nodeType)).toEqual([
      "component",
      "database",
    ]);
    expect(flow.nodes[0]?.data.shape).toBeUndefined();
    expect(toDocument(flow.nodes, flow.edges, 4)).toEqual(document);

    const renamed = toDocument(
      flow.nodes.map((node) =>
        node.id === "n-component"
          ? { ...node, data: { ...node.data, label: "Checkout service" } }
          : node,
      ),
      flow.edges,
      4,
    );
    expect(renamed.nodes[0]).toEqual({
      ...document.nodes[0],
      label: "Checkout service",
    });
    // Renaming preserves the canonical Component identity.
    expect(renamed.nodes[0]?.type).toBe("component");
    expect(stencils[renamed.nodes[0]!.type as "component"].name).toBe(
      "Component",
    );
    expect(renamed.edges).toEqual(document.edges);
    expect(documentValidationMessage(renamed)).toBeNull();
  });

  test("maps saved revision snapshots with a Component to its real stencil", () => {
    const snapshot: DiagramDocument = {
      schemaVersion: 1,
      version: 5,
      nodes: [
        {
          id: "rev-component",
          type: "component",
          position: { x: 0, y: 0 },
          label: "Checkout UI",
        },
        {
          id: "rev-server",
          type: "server",
          position: { x: 320, y: 0 },
          label: "Old checkout",
        },
      ],
      edges: [{ id: "rev-e1", source: "rev-component", target: "rev-server" }],
    };
    const flow = toFlow(snapshot);
    expect(flow.nodes.map((node) => node.data.nodeType)).toEqual([
      "component",
      "server",
    ]);
    expect(stencils[flow.nodes[0]!.data.nodeType as "component"].name).toBe(
      "Component",
    );
    expect(toDocument(flow.nodes, flow.edges, 5)).toEqual(snapshot);
  });

  test("rejects unknown and near-match Component variants", () => {
    const stored = STORED_DOCUMENT.nodes[0]!;
    for (const type of [
      "Component",
      "uml-component",
      "components",
      "component-diagram",
    ]) {
      const invalid: DiagramDocument = {
        ...STORED_DOCUMENT,
        nodes: [{ ...stored, type: type as never }],
        edges: [],
      };
      expect(documentValidationMessage(invalid)).toBe(
        "This diagram contains an unsupported node type.",
      );
    }
  });

  test("round-trips Queue and Worker identities and keeps type after a label change", () => {
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 4,
      nodes: [
        {
          id: "n-api",
          type: "api-service",
          position: { x: 0, y: 20 },
          label: "Orders API",
        },
        {
          id: "n-queue",
          type: "queue",
          position: { x: 200, y: 20 },
          label: "Order jobs",
          colorToken: "accent",
          size: { width: 200, height: 80 },
        },
        {
          id: "n-worker",
          type: "worker",
          position: { x: 420, y: 20 },
          label: "Order processor",
        },
        {
          id: "n-db",
          type: "database",
          position: { x: 640, y: 20 },
          label: "Orders DB",
        },
      ],
      edges: [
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
          target: "n-db",
          label: "Write order record",
          endArrowhead: "arrow",
        },
      ],
    };
    expect(documentValidationMessage(document)).toBeNull();
    const flow = toFlow(document);
    expect(flow.nodes.map((node) => node.data.nodeType)).toEqual([
      "api-service",
      "queue",
      "worker",
      "database",
    ]);
    expect(flow.nodes[1]?.data.shape).toBeUndefined();
    expect(toDocument(flow.nodes, flow.edges, 4)).toEqual(document);

    const renamed = toDocument(
      flow.nodes.map((node) =>
        node.id === "n-queue"
          ? { ...node, data: { ...node.data, label: "Pending jobs" } }
          : node.id === "n-worker"
            ? { ...node, data: { ...node.data, label: "Background worker" } }
            : node,
      ),
      flow.edges,
      4,
    );
    expect(renamed.nodes[1]).toEqual({
      ...document.nodes[1],
      label: "Pending jobs",
    });
    expect(renamed.nodes[1]?.type).toBe("queue");
    expect(renamed.nodes[2]?.type).toBe("worker");
    expect(stencils[renamed.nodes[1]!.type as "queue"].name).toBe("Queue");
    expect(stencils[renamed.nodes[2]!.type as "worker"].name).toBe("Worker");
    expect(renamed.edges).toEqual(document.edges);
    expect(documentValidationMessage(renamed)).toBeNull();
  });

  test("maps saved revision snapshots with Queue and Worker to their real stencils", () => {
    const snapshot: DiagramDocument = {
      schemaVersion: 1,
      version: 5,
      nodes: [
        {
          id: "rev-queue",
          type: "queue",
          position: { x: 0, y: 0 },
          label: "Order jobs",
        },
        {
          id: "rev-worker",
          type: "worker",
          position: { x: 200, y: 0 },
          label: "Order processor",
        },
        {
          id: "rev-db",
          type: "database",
          position: { x: 400, y: 0 },
          label: "Orders DB",
        },
      ],
      edges: [
        {
          id: "rev-e1",
          source: "rev-queue",
          target: "rev-worker",
          label: "Deliver job",
          endArrowhead: "arrow",
        },
        {
          id: "rev-e2",
          source: "rev-worker",
          target: "rev-db",
          label: "Write order record",
          endArrowhead: "arrow",
        },
      ],
    };
    const flow = toFlow(snapshot);
    expect(flow.nodes.map((node) => node.data.nodeType)).toEqual([
      "queue",
      "worker",
      "database",
    ]);
    expect(stencils[flow.nodes[0]!.data.nodeType as "queue"].name).toBe(
      "Queue",
    );
    expect(stencils[flow.nodes[1]!.data.nodeType as "worker"].name).toBe(
      "Worker",
    );
    expect(toDocument(flow.nodes, flow.edges, 5)).toEqual(snapshot);
  });

  test("rejects unknown and near-match Queue and Worker variants", () => {
    const stored = STORED_DOCUMENT.nodes[0]!;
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
      const invalid: DiagramDocument = {
        ...STORED_DOCUMENT,
        nodes: [{ ...stored, type: type as never }],
        edges: [],
      };
      expect(documentValidationMessage(invalid)).toBe(
        "This diagram contains an unsupported node type.",
      );
    }
  });

  test("maps saved revision snapshots with Client and Load balancer to their real stencils", () => {
    const snapshot: DiagramDocument = {
      schemaVersion: 1,
      version: 5,
      nodes: [
        {
          id: "rev-client",
          type: "client",
          position: { x: 0, y: 0 },
          label: "Client",
        },
        {
          id: "rev-lb",
          type: "load-balancer",
          position: { x: 160, y: 0 },
          label: "Load balancer",
        },
        {
          id: "rev-server",
          type: "server",
          position: { x: 320, y: 0 },
          label: "Old checkout",
        },
      ],
      edges: [
        { id: "rev-e1", source: "rev-client", target: "rev-lb" },
        { id: "rev-e2", source: "rev-lb", target: "rev-server" },
      ],
    };
    const flow = toFlow(snapshot);
    expect(flow.nodes.map((node) => node.data.nodeType)).toEqual([
      "client",
      "load-balancer",
      "server",
    ]);
    expect(stencils[flow.nodes[0]!.data.nodeType as "client"].name).toBe(
      "Client",
    );
    expect(stencils[flow.nodes[1]!.data.nodeType as "load-balancer"].name).toBe(
      "Load balancer",
    );
    expect(toDocument(flow.nodes, flow.edges, 5)).toEqual(snapshot);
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
