import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Position, ReactFlowProvider, getBezierPath } from "@xyflow/react";
import {
  diagramLimits,
  type DiagramBendPoint,
  type DiagramDocument,
  type DiagramEdge,
  type DiagramEdgeSide,
} from "@parley/shared";
import { describe, expect, test } from "vitest";
import { DiagramProperties } from "./DiagramProperties.tsx";
import { documentValidationMessage, toDocument, toFlow } from "./document.ts";
import {
  beginBendDrag,
  bendDragConflicts,
  bendPointsComparisonLabel,
  bendPointsEqual,
  completeBendDrag,
  insertBendPoint,
  isValidBendPoints,
  moveBendPoint,
  offsetControlFromLabel,
  previewBendDrag,
  removeBendPoint,
  routedEdgePath,
} from "./edgeRoute.ts";
import { EdgeRouteContext } from "./edgeRouteContext.ts";
import { edgeBendPointsIntent, edgePropertyIntent } from "./intents.ts";
import { editDiagramProperty, type PropertyTarget } from "./properties.ts";
import { compareRevisionDocuments } from "./revisionComparison.ts";
import { parleyEdgeTypes, sameSideEdgePath } from "./ParleySameSideEdge.tsx";
import {
  parseDiagramOperationValue,
  parseServerFrame,
} from "../realtime/messages.ts";
import { applyConfirmedOperation } from "../realtime/model.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";

const twoPoints: DiagramBendPoint[] = [
  { x: 220, y: 40 },
  { x: 260, y: 140 },
];

function withoutRoute(): DiagramDocument {
  const document = routeDocument();
  delete document.edges[0]!.bendPoints;
  return document;
}

function routeDocument(
  edgeOverrides: Partial<DiagramEdge> = {},
): DiagramDocument {
  return {
    schemaVersion: 1,
    version: 5,
    nodes: [
      {
        id: "a",
        type: "shape",
        shape: "rectangle",
        position: { x: 0, y: 0 },
        label: "A",
      },
      {
        id: "b",
        type: "shape",
        shape: "rectangle",
        position: { x: 420, y: 180 },
        label: "B",
      },
    ],
    edges: [
      {
        id: "e",
        source: "a",
        target: "b",
        sourceSide: "left",
        targetSide: "left",
        label: "Route",
        colorToken: "accent",
        startArrowhead: "arrow",
        endArrowhead: "arrow",
        bendPoints: twoPoints,
        ...edgeOverrides,
      },
    ],
  };
}

function edgeElementProps(overrides: Record<string, unknown> = {}) {
  return {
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
    label: "Route",
    style: { stroke: "red" },
    interactionWidth: 24,
    ...overrides,
  };
}

function renderEdge(
  EdgeComponent: unknown,
  overrides: Record<string, unknown> = {},
) {
  return renderToStaticMarkup(
    createElement(
      "svg",
      null,
      createElement(
        ReactFlowProvider,
        null,
        createElement(
          EdgeComponent as never,
          edgeElementProps(overrides) as never,
        ),
      ),
    ),
  );
}

function renderProperties(
  document: DiagramDocument,
  kind: "node" | "edge",
  id: string,
) {
  const flow = toFlow(document);
  for (const element of [...flow.nodes, ...flow.edges]) {
    element.selected = element.id === id;
  }
  return renderToStaticMarkup(
    createElement(DiagramProperties, {
      selection: {
        kind,
        element: kind === "node" ? flow.nodes[0]! : flow.edges[0]!,
      } as never,
      confirmedDocument: document,
      locked: false,
      headingRef: null,
      labelRef: null,
      suspendBlurCommitRef: { current: false },
      onEdit: () => true,
      onRoundingPreview: () => undefined,
      onReturn: () => undefined,
      onDraftChange: () => undefined,
    }),
  );
}

const sidePairs: Array<[DiagramEdgeSide, DiagramEdgeSide]> = [
  ["left", "left"],
  ["right", "right"],
  ["left", "right"],
  ["right", "left"],
];

describe("bend point validation and ordering", () => {
  test("validates finite in-range coordinate pairs and a bounded nonempty list", () => {
    expect(isValidBendPoints(twoPoints)).toBe(true);
    expect(
      isValidBendPoints(
        Array.from({ length: diagramLimits.maxBendPoints }, (_, index) => ({
          x: index,
          y: -index,
        })),
      ),
    ).toBe(true);
    const invalidLists: unknown[] = [
      undefined,
      null,
      [],
      "route",
      {},
      Array.from({ length: diagramLimits.maxBendPoints + 1 }, (_, index) => ({
        x: index,
        y: 0,
      })),
      [{ x: Number.NaN, y: 0 }],
      [{ x: Number.POSITIVE_INFINITY, y: 0 }],
      [{ x: diagramLimits.coordinateLimit + 1, y: 0 }],
      [{ x: 0, y: -diagramLimits.coordinateLimit - 1 }],
      [{ x: "0", y: 0 }],
      [{ x: 0 }],
      [{ x: 0, y: 0, z: 1 }],
      [[0, 0]],
    ];
    for (const invalid of invalidLists) {
      expect(isValidBendPoints(invalid)).toBe(false);
    }
  });

  test("inserts, moves and removes points in path order", () => {
    const first = insertBendPoint([], 0, { x: 10, y: 20 });
    expect(first).toEqual([{ x: 10, y: 20 }]);
    const second = insertBendPoint(first!, 1, { x: 30, y: 40 });
    expect(second).toEqual([
      { x: 10, y: 20 },
      { x: 30, y: 40 },
    ]);
    const between = insertBendPoint(second!, 1, { x: 20, y: 30 });
    expect(between).toEqual([
      { x: 10, y: 20 },
      { x: 20, y: 30 },
      { x: 30, y: 40 },
    ]);
    const atStart = insertBendPoint(between!, 0, { x: 0, y: 0 });
    expect(atStart?.map((point) => point.x)).toEqual([0, 10, 20, 30]);
    expect(insertBendPoint(between!, -1, { x: 0, y: 0 })).toBeNull();
    expect(insertBendPoint(between!, 99, { x: 0, y: 0 })).toBeNull();
    expect(insertBendPoint(between!, 1, { x: Number.NaN, y: 0 })).toBeNull();

    const moved = moveBendPoint(between!, 1, { x: 25, y: 35 });
    expect(moved?.[1]).toEqual({ x: 25, y: 35 });
    expect(between?.[1]).toEqual({ x: 20, y: 30 });
    expect(moveBendPoint(between!, 5, { x: 0, y: 0 })).toBeNull();

    const removed = removeBendPoint(between!, 1);
    expect(removed?.map((point) => point.x)).toEqual([10, 30]);
    expect(removeBendPoint(second!, 0)).toEqual([{ x: 30, y: 40 }]);
    expect(removeBendPoint([{ x: 1, y: 2 }], 0)).toEqual([]);
    expect(removeBendPoint(between!, 4)).toBeNull();

    const full = Array.from(
      { length: diagramLimits.maxBendPoints },
      (_, index) => ({ x: index, y: 0 }),
    );
    expect(insertBendPoint(full, 0, { x: -1, y: 0 })).toBeNull();
  });

  test("leaves legacy documents and snapshots without bend points unchanged", () => {
    const legacy: DiagramDocument = {
      schemaVersion: 1,
      version: 2,
      nodes: routeDocument().nodes,
      edges: [
        {
          id: "e",
          source: "a",
          target: "b",
          label: "Route",
          colorToken: "accent",
        },
      ],
    };
    expect(documentValidationMessage(legacy)).toBeNull();
    const flow = toFlow(legacy);
    expect(flow.edges[0]?.data?.bendPoints).toBeUndefined();
    expect(flow.edges[0]?.type).toBeUndefined();
    expect(toDocument(flow.nodes, flow.edges, 2)).toEqual(legacy);

    const routed = toFlow(routeDocument());
    expect(routed.edges[0]?.type).toBe("same-side");
    expect(routed.edges[0]?.data?.bendPoints).toEqual(twoPoints);
    expect(toDocument(routed.nodes, routed.edges, 5)).toEqual(routeDocument());
  });
});

describe("bend point persistence boundaries", () => {
  test("rejects invalid or excessive bend points in documents and live messages", () => {
    const base = routeDocument();
    for (const bendPoints of [
      [],
      [{ x: Number.NaN, y: 0 }],
      [{ x: diagramLimits.coordinateLimit + 1, y: 0 }],
      [{ x: 0, y: 0, extra: true }],
      Array.from({ length: diagramLimits.maxBendPoints + 1 }, (_, index) => ({
        x: index,
        y: 0,
      })),
    ]) {
      expect(
        documentValidationMessage({
          ...base,
          edges: [{ ...base.edges[0]!, bendPoints: bendPoints as never }],
        }),
      ).toBe(
        `Connection bend points must be 1 to ${diagramLimits.maxBendPoints} finite coordinate pairs within the diagram bounds.`,
      );
      expect(
        parseDiagramOperationValue({
          opId: "bad",
          kind: "edge.patch",
          payload: { id: "e", changes: { bendPoints } },
        }),
      ).toBeNull();
      expect(
        parseDiagramOperationValue({
          opId: "bad-create",
          kind: "edge.create",
          payload: { edge: { ...base.edges[0]!, bendPoints } },
        }),
      ).toBeNull();
    }
    expect(documentValidationMessage(routeDocument())).toBeNull();
    expect(
      parseDiagramOperationValue({
        opId: "route",
        kind: "edge.patch",
        payload: { id: "e", changes: { bendPoints: twoPoints } },
      }),
    ).toEqual({
      opId: "route",
      kind: "edge.patch",
      payload: { id: "e", changes: { bendPoints: twoPoints } },
    });
    expect(
      parseDiagramOperationValue({
        opId: "clear",
        kind: "edge.patch",
        payload: { id: "e", changes: { bendPoints: null } },
      }),
    ).toEqual({
      opId: "clear",
      kind: "edge.patch",
      payload: { id: "e", changes: { bendPoints: null } },
    });
    const snapshot = parseServerFrame(
      JSON.stringify({
        type: "snapshot",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 5,
        document: routeDocument(),
      }),
    );
    expect(snapshot.ok).toBe(true);
    if (snapshot.ok && snapshot.message.type === "snapshot") {
      expect(snapshot.message.document.edges[0]?.bendPoints).toEqual(twoPoints);
    }
    const badSnapshot = parseServerFrame(
      JSON.stringify({
        type: "snapshot",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 5,
        document: {
          ...base,
          edges: [{ ...base.edges[0]!, bendPoints: [{ x: 0 }] }],
        },
      }),
    );
    expect(badSnapshot.ok).toBe(false);
  });

  test("route-only patches preserve label, color, arrowheads and sides", () => {
    const edge = routeDocument().edges[0]!;
    expect(edgeBendPointsIntent(edge, [{ x: 100, y: 80 }])).toEqual({
      kind: "edge.patch",
      payload: { id: "e", changes: { bendPoints: [{ x: 100, y: 80 }] } },
    });
    expect(edgeBendPointsIntent(edge, null)).toEqual({
      kind: "edge.patch",
      payload: { id: "e", changes: { bendPoints: null } },
    });
    expect(edgeBendPointsIntent(edge, twoPoints)).toBeNull();
    expect(edgeBendPointsIntent(edge, [])).toBeNull();
    expect(edgeBendPointsIntent(edge, [{ x: Number.NaN, y: 0 }])).toBeNull();
    expect(
      edgePropertyIntent(edge, { field: "bendPoints", value: null }),
    ).toEqual({
      kind: "edge.patch",
      payload: { id: "e", changes: { bendPoints: null } },
    });
    expect(
      edgePropertyIntent(edge, {
        field: "color",
        value: "danger",
      }),
    ).toEqual({
      kind: "edge.patch",
      payload: { id: "e", changes: { colorToken: "danger" } },
    });

    const updated = applyConfirmedOperation(routeDocument(edge), {
      opId: "move-route",
      kind: "edge.patch",
      payload: { id: "e", changes: { bendPoints: [{ x: 300, y: 330 }] } },
    });
    expect(updated?.edges[0]).toEqual({
      ...edge,
      bendPoints: [{ x: 300, y: 330 }],
    });
    const cleared = applyConfirmedOperation(updated!, {
      opId: "clear-route",
      kind: "edge.patch",
      payload: { id: "e", changes: { bendPoints: null } },
    });
    expect(cleared?.edges[0]).toEqual({
      id: "e",
      source: "a",
      target: "b",
      sourceSide: "left",
      targetSide: "left",
      label: "Route",
      colorToken: "accent",
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });
    expect("bendPoints" in cleared!.edges[0]!).toBe(false);
    expect(
      applyConfirmedOperation(cleared!, {
        opId: "label-after-clear",
        kind: "edge.patch",
        payload: { id: "e", changes: { label: "Renamed" } },
      })?.edges[0],
    ).toMatchObject({
      label: "Renamed",
      colorToken: "accent",
      startArrowhead: "arrow",
      endArrowhead: "arrow",
      sourceSide: "left",
      targetSide: "left",
    });
  });

  test("Properties edits only the route and offers an explicit clear control", () => {
    const document = routeDocument();
    const flow = toFlow(document);
    const edge = flow.edges[0]!;
    edge.selected = true;
    const draft = { ...flow, edges: [edge] };
    const target: PropertyTarget = { kind: "edge", id: "e" };
    const cleared = editDiagramProperty(draft, target, {
      field: "bendPoints",
      value: null,
    });
    expect(cleared.edges[0]?.data?.bendPoints).toBeUndefined();
    expect(toDocument(cleared.nodes, cleared.edges, 5).edges[0]).toEqual({
      id: "e",
      source: "a",
      target: "b",
      sourceSide: "left",
      targetSide: "left",
      label: "Route",
      colorToken: "accent",
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });
    expect(
      editDiagramProperty(draft, target, {
        field: "bendPoints",
        value: [{ x: Number.NaN, y: 0 }],
      }),
    ).toBe(draft);

    const edgeMarkup = renderProperties(document, "edge", "e");
    expect(edgeMarkup).toContain("Bend points");
    expect(edgeMarkup).toContain("2 points");
    expect(edgeMarkup).toContain("Clear bend points");
    const nodeMarkup = renderProperties(document, "node", "a");
    expect(nodeMarkup).not.toContain("Clear bend points");
  });
});

describe("manual route geometry", () => {
  test.each(sidePairs)(
    "draws %s → %s points in saved order with outward endpoint lead-ins",
    (sourceSide, targetSide) => {
      const geometry = routedEdgePath({
        sourceX: 100,
        sourceY: 20,
        targetX: 400,
        targetY: 240,
        sourceSide,
        targetSide,
        bendPoints: twoPoints,
      });
      const commands = geometry.path.split(" ");
      const coords = geometry.path
        .match(/-?[\d.]+,-?[\d.]+/g)!
        .map((pair) => pair.split(",").map(Number) as [number, number]);
      expect(coords[0]).toEqual([100, 20]);
      expect(coords[coords.length - 1]).toEqual([400, 240]);
      expect(coords).toContainEqual([220, 40]);
      expect(coords).toContainEqual([260, 140]);
      // Bend order stays source -> first -> second -> target.
      expect(coords.findIndex(([x, y]) => x === 220 && y === 40)).toBeLessThan(
        coords.findIndex(([x, y]) => x === 260 && y === 140),
      );
      expect(commands.filter((part) => part === "M")).toHaveLength(1);
      expect(commands.filter((part) => part === "L")).toHaveLength(
        coords.length - 1,
      );
      // First segment leaves horizontally outward from the chosen source side.
      const sourceOutward = sourceSide === "left" ? -1 : 1;
      expect(coords[1]![1]).toBe(20);
      expect((coords[1]![0] - 100) * sourceOutward).toBeGreaterThan(0);
      // Last segment approaches horizontally from outside the chosen target side.
      const targetOutward = targetSide === "left" ? -1 : 1;
      const previous = coords[coords.length - 2]!;
      expect(previous[1]).toBe(240);
      expect((previous[0] - 400) * targetOutward).toBeGreaterThan(0);
      expect((400 - previous[0]) * targetOutward).toBeLessThan(0);

      expect(
        geometry.insertionAnchors.map((anchor) => anchor.insertIndex),
      ).toEqual([0, 1, 2]);
      const midpointX = (geometry.vertices[0]!.x + geometry.vertices[1]!.x) / 2;
      expect(Number.isFinite(midpointX)).toBe(true);
      expect(geometry.labelX).toBeGreaterThanOrEqual(100);
      expect(geometry.labelX).toBeLessThanOrEqual(400);
    },
  );

  test("omits a lead-in when the first or last point already leaves horizontally", () => {
    const geometry = routedEdgePath({
      sourceX: 100,
      sourceY: 20,
      targetX: 400,
      targetY: 20,
      sourceSide: "right",
      targetSide: "left",
      bendPoints: [
        { x: 200, y: 20 },
        { x: 300, y: 20 },
      ],
    });
    expect(
      geometry.vertices.some((vertex) => vertex.role === "sourceLead"),
    ).toBe(false);
    expect(
      geometry.vertices.some((vertex) => vertex.role === "targetLead"),
    ).toBe(false);
    expect(geometry.path).toBe("M 100,20 L 200,20 L 300,20 L 400,20");
  });

  test("keeps legacy curves and restores them when the final bend point is removed", () => {
    const legacySameSide = sameSideEdgePath({
      sourceX: 100,
      sourceY: 20,
      targetX: 150,
      targetY: 200,
      sourcePosition: Position.Left,
    });
    const [bezierPath] = getBezierPath({
      sourceX: 100,
      sourceY: 20,
      sourcePosition: Position.Right,
      targetX: 400,
      targetY: 200,
      targetPosition: Position.Left,
    });
    const sameMarkup = renderEdge(parleyEdgeTypes["same-side"], {
      type: "same-side",
      selected: false,
    });
    expect(sameMarkup).toContain(`d="${legacySameSide.path}"`);
    const defaultMarkup = renderEdge(parleyEdgeTypes.default, {
      type: undefined,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      sourceX: 100,
      sourceY: 20,
      targetX: 400,
      targetY: 200,
    });
    expect(defaultMarkup).toContain(`d="${bezierPath}"`);

    const routedGeometry = routedEdgePath({
      sourceX: 100,
      sourceY: 20,
      targetX: 150,
      targetY: 200,
      sourceSide: "left",
      targetSide: "left",
      bendPoints: twoPoints,
    });
    const routedMarkup = renderEdge(parleyEdgeTypes["same-side"], {
      data: { bendPoints: twoPoints },
      selected: false,
      markerStart: "url(#start)",
      markerEnd: "url(#end)",
    });
    expect(routedMarkup).toContain(`d="${routedGeometry.path}"`);
    expect(routedMarkup).toContain('marker-start="url(#start)"');
    expect(routedMarkup).toContain('marker-end="url(#end)"');
    expect(routedMarkup).toContain('style="stroke:red"');
    expect(routedMarkup).toContain(">Route</text>");
    expect(routedMarkup).toContain(
      'stroke-width="24" class="react-flow__edge-interaction"',
    );
    expect(routedMarkup).not.toContain("parley-edge-bend");
    expect(routedMarkup).not.toContain("parley-edge-add");

    const withoutPoints = withoutRoute();
    expect(withoutPoints.edges[0]?.bendPoints).toBeUndefined();
    expect(
      renderEdge(parleyEdgeTypes["same-side"], {
        data: {},
        selected: false,
      }),
    ).toContain(`d="${legacySameSide.path}"`);
  });

  test("offsets insertion controls away from a visible label", () => {
    const anchor = {
      x: 100,
      y: 100,
      tangentX: 1,
      tangentY: 0,
    };
    expect(offsetControlFromLabel(anchor, { x: 100, y: 100 }, false)).toEqual({
      x: 100,
      y: 100,
    });
    expect(offsetControlFromLabel(anchor, null, true)).toEqual({
      x: 100,
      y: 100,
    });
    const moved = offsetControlFromLabel(anchor, { x: 100, y: 100 }, true);
    expect(Math.hypot(moved.x - 100, moved.y - 100)).toBeGreaterThanOrEqual(24);
  });

  test("comparison reports route changes and treats identical routes as equal", () => {
    const before = withoutRoute();
    const after = routeDocument();
    const changed = compareRevisionDocuments(before, after).changed[0];
    expect(changed?.fields).toEqual([
      {
        field: "bendPoints",
        label: "Bend points",
        before: "None",
        after: "2 points: (220, 40), (260, 140)",
      },
    ]);
    const routeMoved = routeDocument({
      bendPoints: [{ x: 230, y: 50 }],
    });
    expect(
      compareRevisionDocuments(after, routeMoved).changed[0]?.fields,
    ).toEqual([
      {
        field: "bendPoints",
        label: "Bend points",
        before: "2 points: (220, 40), (260, 140)",
        after: "1 point: (230, 50)",
      },
    ]);
    expect(compareRevisionDocuments(after, routeDocument()).identical).toBe(
      true,
    );
    expect(bendPointsComparisonLabel(undefined)).toBe("None");
    expect(bendPointsComparisonLabel([])).toBe("None");
    expect(bendPointsEqual([], undefined)).toBe(true);
  });
});

describe("local drag cancellation and conflicts", () => {
  test("previews locally and commits one final route on release", () => {
    const start = beginBendDrag("e", 1, twoPoints)!;
    const preview = previewBendDrag(start, { x: 240, y: 120 });
    expect(start.points).toEqual(twoPoints);
    expect(preview.points).toEqual([
      { x: 220, y: 40 },
      { x: 240, y: 120 },
    ]);
    const outcome = completeBendDrag(
      preview,
      { x: 250, y: 130 },
      twoPoints,
      true,
    );
    expect(outcome).toEqual({
      outcome: "commit",
      points: [
        { x: 220, y: 40 },
        { x: 250, y: 130 },
      ],
    });
    expect(completeBendDrag(start, null, twoPoints, true)).toEqual({
      outcome: "discard",
      reason: "unchanged",
    });
    expect(completeBendDrag(start, null, undefined, true)).toEqual({
      outcome: "discard",
      reason: "conflict",
    });
  });

  test("discards drags when the edge was deleted or its remote route changed", () => {
    const session = beginBendDrag("e", 0, twoPoints)!;
    const preview = previewBendDrag(session, { x: 10, y: 10 });
    expect(completeBendDrag(preview, null, twoPoints, false)).toEqual({
      outcome: "discard",
      reason: "deleted",
    });
    expect(
      completeBendDrag(
        preview,
        null,
        [
          { x: 500, y: 500 },
          { x: 600, y: 600 },
        ],
        true,
      ),
    ).toEqual({ outcome: "discard", reason: "conflict" });
    expect(bendDragConflicts(session, twoPoints)).toBe(false);
    expect(
      bendDragConflicts(session, [{ x: 999, y: 999 }, ...twoPoints.slice(1)]),
    ).toBe(true);
    expect(beginBendDrag("e", 9, twoPoints)).toBeNull();
    expect(beginBendDrag("e", 0, [])).toBeNull();
  });

  test("wires selection-only handles, keyboard removal safety and cancel paths", () => {
    const componentSource = readFileSync(
      fileURLToPath(new URL("./ParleySameSideEdge.tsx", import.meta.url)),
      "utf8",
    );
    expect(componentSource).toMatch(
      /const showEdit =\s*routeContext\?\.editable === true &&\s*props\.selected === true/,
    );
    expect(componentSource).toContain("onPointerCancel={(event) =>");
    expect(componentSource).toContain("finishBendDrag(index, event, true)");
    expect(componentSource).toContain(
      'window.addEventListener("keydown", handleKeyDown, true)',
    );
    expect(componentSource).toContain("cancelDrag();");
    expect(componentSource).toMatch(
      /function handleBendKeyDown\([\s\S]*?event\.stopPropagation\(\);[\s\S]*?if \(key === "Delete" \|\| key === "Backspace"\) \{\s*event\.preventDefault\(\);/,
    );
    expect(componentSource).toMatch(
      /key === "ArrowLeft" \|\|\s*key === "ArrowRight" \|\|\s*key === "ArrowUp" \|\|\s*key === "ArrowDown"/,
    );
    expect(componentSource).toContain("completeBendDrag(");
    const cancelBlock = componentSource.slice(
      componentSource.indexOf("const cancelDrag = useCallback"),
      componentSource.indexOf(
        "useEffect(() => {",
        componentSource.indexOf("const cancelDrag = useCallback"),
      ),
    );
    expect(cancelBlock).not.toContain("commitBendPoints");
    expect(componentSource).toContain('if (outcome.outcome === "commit")');
    const revisionPreviewSource = readFileSync(
      fileURLToPath(new URL("./DiagramRevisionPreview.tsx", import.meta.url)),
      "utf8",
    );
    expect(revisionPreviewSource).toContain("edgeTypes={parleyEdgeTypes}");
    expect(revisionPreviewSource).not.toContain("EdgeRouteContext");
    // Selected edges in a read-only mount have no route context and expose no handles.
    const selectedReadOnly = renderToStaticMarkup(
      createElement(
        "svg",
        null,
        createElement(
          ReactFlowProvider,
          null,
          createElement(
            parleyEdgeTypes["same-side"]!,
            edgeElementProps({
              data: { bendPoints: twoPoints },
              selected: true,
            }) as never,
          ),
        ),
      ),
    );
    expect(selectedReadOnly).not.toContain("parley-edge-bend");
    expect(selectedReadOnly).not.toContain("parley-edge-add");
    // A disabled route context also keeps handles off the read-only renderer.
    const editableReadOnly = renderToStaticMarkup(
      createElement(
        "svg",
        null,
        createElement(
          ReactFlowProvider,
          null,
          createElement(
            EdgeRouteContext.Provider,
            {
              value: {
                editable: false,
                commitBendPoints: () => false,
                beginRouteEdit: () => undefined,
                endRouteEdit: () => undefined,
              },
            },
            createElement(
              parleyEdgeTypes["same-side"]!,
              edgeElementProps({
                data: { bendPoints: twoPoints },
                selected: true,
              }) as never,
            ),
          ),
        ),
      ),
    );
    expect(editableReadOnly).not.toContain("parley-edge-bend");
  });
});
