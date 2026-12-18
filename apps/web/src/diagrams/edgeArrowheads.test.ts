import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { DiagramDocument, DiagramEdge } from "@parley/shared";
import { DiagramProperties } from "./DiagramProperties.tsx";
import { documentValidationMessage, toDocument, toFlow } from "./document.ts";
import { edgePropertyIntent } from "./intents.ts";
import { editDiagramProperty, type PropertyTarget } from "./properties.ts";
import { compareRevisionDocuments } from "./revisionComparison.ts";
import { parseDiagramOperationValue } from "../realtime/messages.ts";
import { applyConfirmedOperation } from "../realtime/model.ts";

function edgeDocument(overrides: Partial<DiagramEdge> = {}): DiagramDocument {
  return {
    schemaVersion: 1,
    version: 4,
    nodes: [
      {
        id: "a",
        type: "shape",
        shape: "diamond",
        position: { x: 0, y: 0 },
        label: "Decision",
      },
      {
        id: "b",
        type: "shape",
        shape: "rectangle",
        position: { x: 220, y: 0 },
        label: "Next",
      },
    ],
    edges: [
      {
        id: "e",
        source: "a",
        target: "b",
        label: "Yes",
        colorToken: "accent",
        ...overrides,
      },
    ],
  };
}

const edgeTarget: PropertyTarget = { kind: "edge", id: "e" };

function selectEdge(document: DiagramDocument) {
  const flow = toFlow(document);
  flow.edges[0]!.selected = true;
  return flow;
}

function renderProperties(
  document: DiagramDocument,
  kind: "node" | "edge",
  id: string,
): string {
  const flow = toFlow(document);
  const selection =
    kind === "edge"
      ? {
          kind: "edge" as const,
          element: (() => {
            const edge = flow.edges.find((item) => item.id === id)!;
            edge.selected = true;
            return edge;
          })(),
        }
      : {
          kind: "node" as const,
          element: (() => {
            const node = flow.nodes.find((item) => item.id === id)!;
            node.selected = true;
            return node;
          })(),
        };
  return renderToStaticMarkup(
    createElement(DiagramProperties, {
      selection,
      confirmedDocument: document,
      locked: false,
      headingRef: createRef<HTMLHeadingElement>(),
      labelRef: createRef<HTMLTextAreaElement>(),
      suspendBlurCommitRef: { current: false },
      onEdit: vi.fn(() => true),
      onRoundingPreview: vi.fn(),
      onReturn: () => {},
      onDraftChange: () => {},
    }),
  );
}

describe("edge arrowheads rendering and defaults", () => {
  test("legacy connections have no markers and round-trip without arrowhead fields", () => {
    const document = edgeDocument();
    const flow = toFlow(document);
    expect(flow.edges[0]?.markerStart).toBeUndefined();
    expect(flow.edges[0]?.markerEnd).toBeUndefined();
    expect(toDocument(flow.nodes, flow.edges, 4)).toEqual(document);
    expect(documentValidationMessage(document)).toBeNull();
  });

  test("all four start/end combinations set matching markers and round-trip", () => {
    const combinations = [
      ["none", "none", false, false],
      ["arrow", "none", true, false],
      ["none", "arrow", false, true],
      ["arrow", "arrow", true, true],
    ] as const;
    for (const [start, end, hasStart, hasEnd] of combinations) {
      const document = edgeDocument({
        ...(start === "none" ? {} : { startArrowhead: start }),
        ...(end === "none" ? {} : { endArrowhead: end }),
      });
      const flow = toFlow(document);
      const edge = flow.edges[0]!;
      expect(edge.markerStart).toEqual(
        hasStart
          ? { type: "arrowclosed", color: "var(--color-accent)" }
          : undefined,
      );
      expect(edge.markerEnd).toEqual(
        hasEnd
          ? { type: "arrowclosed", color: "var(--color-accent)" }
          : undefined,
      );
      expect(toDocument(flow.nodes, flow.edges, 4)).toEqual(document);
      expect(documentValidationMessage(document)).toBeNull();
    }
  });

  test("default-colored edges use the default stroke color for markers", () => {
    const document = edgeDocument({ endArrowhead: "arrow" });
    delete document.edges[0]!.colorToken;
    const edge = toFlow(document).edges[0]!;
    expect(edge.markerEnd).toEqual({
      type: "arrowclosed",
      color: "var(--color-border-control)",
    });
  });

  test("changing line color updates existing arrowhead marker colors", () => {
    const flow = selectEdge(edgeDocument({ endArrowhead: "arrow" }));
    const tinted = editDiagramProperty(flow, edgeTarget, {
      field: "color",
      value: "danger",
    });
    expect(tinted.edges[0]?.markerEnd).toEqual({
      type: "arrowclosed",
      color: "var(--color-danger)",
    });
    const cleared = editDiagramProperty(tinted, edgeTarget, {
      field: "color",
      value: "",
    });
    expect(cleared.edges[0]?.markerEnd).toEqual({
      type: "arrowclosed",
      color: "var(--color-border-control)",
    });
  });
});

describe("edge arrowhead property edits and intents", () => {
  test("editing one end preserves the other end, label, color and endpoints", () => {
    const flow = selectEdge(
      edgeDocument({ startArrowhead: "arrow", endArrowhead: "arrow" }),
    );
    const startCleared = editDiagramProperty(flow, edgeTarget, {
      field: "startArrowhead",
      value: "none",
    });
    const saved = toDocument(startCleared.nodes, startCleared.edges, 4);
    expect(saved.edges[0]).toEqual({
      id: "e",
      source: "a",
      target: "b",
      label: "Yes",
      colorToken: "accent",
      endArrowhead: "arrow",
    });
    expect(startCleared.edges[0]?.markerStart).toBeUndefined();
    expect(startCleared.edges[0]?.markerEnd).toBeDefined();

    const endAdded = editDiagramProperty(
      selectEdge(edgeDocument({ startArrowhead: "arrow" })),
      edgeTarget,
      { field: "endArrowhead", value: "arrow" },
    );
    expect(toDocument(endAdded.nodes, endAdded.edges, 4).edges[0]).toEqual({
      id: "e",
      source: "a",
      target: "b",
      label: "Yes",
      colorToken: "accent",
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });
  });

  test("rejects invalid arrowheads, node targets and unsupported edge fields", () => {
    const flow = selectEdge(edgeDocument());
    expect(
      editDiagramProperty(flow, edgeTarget, {
        field: "startArrowhead",
        value: "triangle" as never,
      }),
    ).toBe(flow);
    expect(
      editDiagramProperty(flow, edgeTarget, {
        field: "shape",
        value: "ellipse",
      }),
    ).toBe(flow);
    expect(
      editDiagramProperty(flow, edgeTarget, {
        field: "cornerRounding",
        value: 20,
      }),
    ).toBe(flow);

    const nodeFlow = toFlow(edgeDocument());
    nodeFlow.nodes[0]!.selected = true;
    const nodeTarget: PropertyTarget = { kind: "node", id: "a" };
    expect(
      editDiagramProperty(nodeFlow, nodeTarget, {
        field: "startArrowhead",
        value: "arrow",
      }),
    ).toBe(nodeFlow);
    expect(
      editDiagramProperty(nodeFlow, nodeTarget, {
        field: "endArrowhead",
        value: "arrow",
      }),
    ).toBe(nodeFlow);
  });

  test("property intents send only the changed end and clear None to null", () => {
    const edge = edgeDocument({ endArrowhead: "arrow" }).edges[0]!;
    expect(
      edgePropertyIntent(edge, { field: "startArrowhead", value: "arrow" }),
    ).toEqual({
      kind: "edge.patch",
      payload: { id: "e", changes: { startArrowhead: "arrow" } },
    });
    expect(
      edgePropertyIntent(edge, { field: "endArrowhead", value: "none" }),
    ).toEqual({
      kind: "edge.patch",
      payload: { id: "e", changes: { endArrowhead: null } },
    });
    expect(
      edgePropertyIntent(edge, { field: "endArrowhead", value: "arrow" }),
    ).toBeNull();
    expect(
      edgePropertyIntent(edge, {
        field: "startArrowhead",
        value: "triangle" as never,
      }),
    ).toBeNull();
  });
});

describe("edge arrowhead validation and live model", () => {
  test("save validation accepts none/arrow and rejects invalid values", () => {
    expect(
      documentValidationMessage(
        edgeDocument({ startArrowhead: "none", endArrowhead: "arrow" }),
      ),
    ).toBeNull();
    for (const arrowhead of ["triangle", "", null, 1] as unknown[]) {
      const document = edgeDocument();
      (document.edges[0] as unknown as Record<string, unknown>).endArrowhead =
        arrowhead;
      expect(documentValidationMessage(document)).toBe(
        "Edge arrowheads must be none or arrow.",
      );
    }
  });

  test("realtime parsing accepts arrowhead patches and rejects invalid values", () => {
    expect(
      parseDiagramOperationValue({
        opId: "arrow-patch",
        kind: "edge.patch",
        payload: { id: "e", changes: { endArrowhead: "arrow" } },
      }),
    ).not.toBeNull();
    expect(
      parseDiagramOperationValue({
        opId: "clear-patch",
        kind: "edge.patch",
        payload: { id: "e", changes: { startArrowhead: null } },
      }),
    ).not.toBeNull();
    expect(
      parseDiagramOperationValue({
        opId: "arrow-create",
        kind: "edge.create",
        payload: {
          edge: {
            id: "e2",
            source: "a",
            target: "b",
            startArrowhead: "arrow",
            endArrowhead: "arrow",
          },
        },
      }),
    ).not.toBeNull();
    for (const changes of [
      { startArrowhead: "triangle" },
      { endArrowhead: "arrowhead" },
      { colorToken: "accent", startArrowhead: 1 },
    ]) {
      expect(
        parseDiagramOperationValue({
          opId: "bad-patch",
          kind: "edge.patch",
          payload: { id: "e", changes },
        }),
      ).toBeNull();
    }
  });

  test("live model changes one end while preserving label, color, other end and endpoints", () => {
    const document = edgeDocument({ startArrowhead: "arrow" });
    const withEnd = applyConfirmedOperation(document, {
      opId: "end-arrow",
      kind: "edge.patch",
      payload: { id: "e", changes: { endArrowhead: "arrow" } },
    });
    expect(withEnd?.edges[0]).toEqual({
      ...document.edges[0],
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });
    const clearedStart = applyConfirmedOperation(withEnd!, {
      opId: "clear-start",
      kind: "edge.patch",
      payload: { id: "e", changes: { startArrowhead: null } },
    });
    expect(clearedStart?.edges[0]).toEqual({
      id: "e",
      source: "a",
      target: "b",
      label: "Yes",
      colorToken: "accent",
      endArrowhead: "arrow",
    });
    expect("startArrowhead" in clearedStart!.edges[0]!).toBe(false);
  });
});

describe("edge arrowhead comparison and Properties control", () => {
  test("comparison reports arrowhead changes and treats absent as None", () => {
    const before = edgeDocument();
    const after = edgeDocument({
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });
    expect(compareRevisionDocuments(before, after).changed[0]?.fields).toEqual([
      {
        field: "startArrowhead",
        label: "Start arrowhead",
        before: "None",
        after: "Arrow",
      },
      {
        field: "endArrowhead",
        label: "End arrowhead",
        before: "None",
        after: "Arrow",
      },
    ]);
    expect(
      compareRevisionDocuments(
        before,
        edgeDocument({ startArrowhead: "none", endArrowhead: "none" }),
      ).identical,
    ).toBe(true);
    expect(before.edges[0]).toEqual({
      id: "e",
      source: "a",
      target: "b",
      label: "Yes",
      colorToken: "accent",
    });
  });

  test("Properties shows Start and End controls for one connection only", () => {
    const markup = renderProperties(
      edgeDocument({ startArrowhead: "arrow" }),
      "edge",
      "e",
    );
    expect(markup).toContain(">Start</label>");
    expect(markup).toContain(">End</label>");
    expect(markup).toContain("diagram-property-start-arrowhead");
    expect(markup).toContain("diagram-property-end-arrowhead");
    expect(markup).toContain("None");
    expect(markup).toContain("Arrow");
    expect(markup).toContain("Start is the source; End is the target.");
    expect(markup).toContain(
      'aria-describedby="diagram-property-arrowhead-help"',
    );

    const nodeMarkup = renderProperties(edgeDocument(), "node", "a");
    expect(nodeMarkup).not.toContain("diagram-property-start-arrowhead");
    expect(nodeMarkup).not.toContain("Start is the source");
  });
});
