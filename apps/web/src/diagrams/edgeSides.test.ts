import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ConnectionMode,
  Position,
  ReactFlow,
  ReactFlowProvider,
} from "@xyflow/react";
import type { DiagramDocument, DiagramEdgeSide } from "@parley/shared";
import { expect, test } from "vitest";
import { parseDiagramOperationValue } from "../realtime/messages.ts";
import {
  documentValidationMessage,
  edgeFromConnection,
  toDocument,
  toFlow,
} from "./document.ts";
import { ParleyCanvasNode } from "./ParleyCanvasNode.tsx";
import { parleyEdgeTypes, sameSideEdgePath } from "./ParleySameSideEdge.tsx";
import { compareRevisionDocuments } from "./revisionComparison.ts";

const document: DiagramDocument = {
  schemaVersion: 1,
  version: 1,
  nodes: [
    {
      id: "a",
      type: "shape",
      shape: "rectangle",
      label: "",
      fill: "none",
      position: { x: 300, y: 0 },
    },
    {
      id: "b",
      type: "shape",
      shape: "diamond",
      label: "Diamond",
      size: { width: 200, height: 80 },
      cornerRounding: 100,
      position: { x: 0, y: 200 },
    },
  ],
  edges: [{ id: "e", source: "a", target: "b" }],
};

const sides: Array<[DiagramEdgeSide, DiagramEdgeSide]> = [
  ["left", "left"],
  ["right", "right"],
  ["left", "right"],
  ["right", "left"],
];

test.each(sides)(
  "keeps %s → %s in gesture order through projection, movement, and serialization",
  (sourceSide, targetSide) => {
    const edge = edgeFromConnection(
      {
        source: "a",
        target: "b",
        sourceHandle: sourceSide,
        targetHandle: targetSide,
      },
      "e",
    )!;
    expect(edge).toEqual({
      id: "e",
      source: "a",
      target: "b",
      sourceSide,
      targetSide,
    });
    const graph = { ...document, edges: [edge] };
    const flow = toFlow(graph);
    expect(flow.edges[0]).toMatchObject({
      source: "a",
      target: "b",
      sourceHandle: sourceSide,
      targetHandle: targetSide,
    });
    expect(flow.edges[0]!.type).toBe(
      sourceSide === targetSide ? "same-side" : undefined,
    );
    flow.nodes[0]!.position = { x: -300, y: 0 };
    expect(toDocument(flow.nodes, flow.edges, 1).edges).toEqual([edge]);
  },
);

test("keeps legacy opposite-side routing and self-loops without writing defaults", () => {
  const graph = { ...document, edges: [{ id: "e", source: "a", target: "a" }] };
  const flow = toFlow(graph);
  expect(flow.edges[0]).toMatchObject({
    sourceHandle: "right",
    targetHandle: "left",
  });
  expect(flow.edges[0]!.type).toBeUndefined();
  expect(toDocument(flow.nodes, flow.edges, 1)).toEqual(graph);
});

test.each(["sourceSide", "targetSide"] as const)(
  "rejects invalid %s at save and live parsing boundaries",
  (field) => {
    for (const invalid of ["top", "Left", "", null, 1]) {
      const edge = { ...document.edges[0]!, [field]: invalid };
      expect(documentValidationMessage({ ...document, edges: [edge] })).toBe(
        "Connection sides must be left or right.",
      );
      expect(
        parseDiagramOperationValue({
          opId: "edge",
          kind: "edge.create",
          payload: { edge },
        }),
      ).toBeNull();
    }
  },
);

test("comparison reports effective side changes and treats explicit default sides as equal", () => {
  const withSides = (
    sourceSide: DiagramEdgeSide,
    targetSide: DiagramEdgeSide,
  ) => ({
    ...document,
    edges: [{ ...document.edges[0]!, sourceSide, targetSide }],
  });
  expect(
    compareRevisionDocuments(document, withSides("right", "left")).changed,
  ).toEqual([]);
  expect(
    compareRevisionDocuments(document, withSides("left", "right")).changed[0]
      ?.fields,
  ).toEqual([
    {
      field: "sourceSide",
      label: "Source side",
      before: "Right",
      after: "Left",
    },
    {
      field: "targetSide",
      label: "Target side",
      before: "Left",
      after: "Right",
    },
  ]);
});

test.each([Position.Left, Position.Right])(
  "same-side curves leave and enter %s with outward horizontal tangents",
  (sourcePosition) => {
    const sign = sourcePosition === Position.Left ? -1 : 1;
    const sourceX = 100;
    const targetX = 5000;
    for (const targetY of [170, 20]) {
      const { path, labelX, labelY } = sameSideEdgePath({
        sourceX,
        sourceY: 20,
        targetX,
        targetY,
        sourcePosition,
      });
      const points = path
        .match(/-?[\d.]+,-?[\d.]+/g)!
        .map((point) => point.split(",").map(Number));
      expect(points[0]).toEqual([sourceX, 20]);
      expect(points[8]).toEqual([targetX, targetY]);
      expect(points[1]![1]).toBe(20);
      expect(points[7]![1]).toBe(targetY);
      expect((points[1]![0]! - sourceX) * sign).toBeGreaterThan(0);
      expect((points[7]![0]! - targetX) * sign).toBeGreaterThan(0);
      expect(points[4]).toEqual([labelX, labelY]);
      const outside =
        sign < 0 ? Math.min(sourceX, targetX) : Math.max(sourceX, targetX);
      for (const [x] of points.slice(1, 8)) {
        expect((x! - outside) * sign).toBeGreaterThan(0);
      }
      if (targetY === 20) expect(labelY).not.toBe(20);
    }
  },
);

test("a same-side curve extends beyond the slanted outline of a large parallelogram", () => {
  const { path, labelX } = sameSideEdgePath({
    sourceX: 240,
    sourceY: 1000,
    targetX: 240,
    targetY: 3200,
    sourcePosition: Position.Left,
    outsideBoundaryX: 0,
  });
  expect(labelX).toBeLessThan(0);
  const controls = path.match(/-?[\d.]+,-?[\d.]+/g)!.slice(1, -1);
  for (const point of controls)
    expect(Number(point.split(",")[0])).toBeLessThan(0);
});

test("the shared canvas renderer shows only saved shape labels and supplies two handles per shape", () => {
  const flow = toFlow({
    ...document,
    nodes: document.nodes.map((node) => ({
      ...node,
      size: node.size ?? { width: 160, height: 56 },
    })),
  });
  const markup = renderToStaticMarkup(
    createElement(ReactFlow, {
      nodes: flow.nodes,
      nodeTypes: { parley: ParleyCanvasNode },
      edgeTypes: parleyEdgeTypes,
      connectionMode: ConnectionMode.Loose,
    }),
  );
  expect(markup).toContain('aria-label="Rectangle"');
  expect(markup).not.toContain(">Rectangle</span>");
  expect(markup).toContain(">Diamond</span>");
  expect(markup.match(/data-handleid="left"/g)).toHaveLength(2);
  expect(markup.match(/data-handleid="right"/g)).toHaveLength(2);
});

test("the same-side edge renders its markers and interaction path", () => {
  const renderEdge = parleyEdgeTypes["same-side"]!;
  const markup = renderToStaticMarkup(
    createElement(
      "svg",
      null,
      createElement(
        ReactFlowProvider,
        null,
        createElement(renderEdge, {
          id: "e",
          source: "a",
          target: "b",
          type: "same-side",
          data: {},
          sourceX: 100,
          sourceY: 20,
          targetX: 150,
          targetY: 200,
          sourcePosition: Position.Left,
          targetPosition: Position.Left,
          selected: false,
          selectable: true,
          deletable: true,
          markerStart: "url(#start)",
          markerEnd: "url(#end)",
          label: "Review",
          style: { stroke: "red" },
          interactionWidth: 24,
        }),
      ),
    ),
  );
  expect(markup).toContain('marker-start="url(#start)"');
  expect(markup).toContain('marker-end="url(#end)"');
  expect(markup).toContain('style="stroke:red"');
  expect(markup).toContain(
    'stroke-width="24" class="react-flow__edge-interaction"',
  );
});
