import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { DiagramDocument, DiagramNode } from "@parley/shared";
import { DiagramProperties } from "./DiagramProperties.tsx";
import { documentValidationMessage, toDocument, toFlow } from "./document.ts";
import { nodePropertyIntent } from "./intents.ts";
import { editDiagramProperty, type PropertyTarget } from "./properties.ts";
import { compareRevisionDocuments } from "./revisionComparison.ts";
import { applyConfirmedOperation } from "../realtime/model.ts";
import { parseDiagramOperationValue } from "../realtime/messages.ts";
import {
  beginRoundingPointer,
  cancelRoundingPointer,
  changeRoundingValue,
  createRoundingControlState,
  endRoundingPointer,
  syncRoundingValue,
} from "./roundingControl.ts";

const propertiesSource = readFileSync(
  fileURLToPath(new URL("./DiagramProperties.tsx", import.meta.url)),
  "utf8",
);
const pageSource = readFileSync(
  fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
  "utf8",
);
const nodeSource = readFileSync(
  fileURLToPath(new URL("./ParleyCanvasNode.tsx", import.meta.url)),
  "utf8",
);

function documentWith(node: DiagramDocument["nodes"][number]): DiagramDocument {
  return { schemaVersion: 1, version: 6, nodes: [node], edges: [] };
}

function renderProperties(
  document: DiagramDocument,
  id: string,
  locked = false,
): string {
  const flow = toFlow(document);
  const selected = {
    ...flow,
    nodes: flow.nodes.map((node) => ({
      ...node,
      selected: node.id === id,
    })),
  };
  const selection = {
    kind: "node" as const,
    element: selected.nodes.find((node) => node.id === id)!,
  };
  return renderToStaticMarkup(
    createElement(DiagramProperties, {
      selection,
      confirmedDocument: document,
      locked,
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

describe("corner rounding control state", () => {
  test("previews pointer movement locally and commits once at pointer end", () => {
    let state = createRoundingControlState(10);
    state = beginRoundingPointer(state);
    for (const value of [25, 40, 60, 75]) {
      const result = changeRoundingValue(state, value);
      expect(result.commit).toBeNull();
      state = result.state;
    }
    expect(state.value).toBe(75);
    expect(state.committed).toBe(10);
    const finished = endRoundingPointer(state);
    expect(finished.commit).toBe(75);
    expect(finished.state).toEqual({
      value: 75,
      committed: 75,
      pointerActive: false,
    });
    expect(endRoundingPointer(finished.state).commit).toBeNull();
  });

  test("commits each keyboard adjustment without a pointer", () => {
    let state = createRoundingControlState(0);
    const first = changeRoundingValue(state, 1);
    expect(first.commit).toBe(1);
    state = first.state;
    const second = changeRoundingValue(state, 50);
    expect(second.commit).toBe(50);
    expect(second.state.value).toBe(50);
    expect(changeRoundingValue(second.state, 50).commit).toBeNull();
  });

  test("cancels a pending pointer preview, ignores invalid values and syncs remote values", () => {
    let state = beginRoundingPointer(createRoundingControlState(20));
    state = changeRoundingValue(state, 80).state;
    expect(cancelRoundingPointer(state)).toEqual({
      value: 20,
      committed: 20,
      pointerActive: false,
    });
    for (const invalid of [-1, 101, 1.5, Number.NaN]) {
      expect(
        changeRoundingValue(createRoundingControlState(20), invalid),
      ).toEqual({
        state: createRoundingControlState(20),
        commit: null,
      });
    }
    const active = changeRoundingValue(
      beginRoundingPointer(createRoundingControlState(20)),
      80,
    ).state;
    // A remote change does not disturb an active pointer preview.
    expect(syncRoundingValue(active, 30).value).toBe(80);
    expect(syncRoundingValue(createRoundingControlState(20), 30)).toEqual({
      value: 30,
      committed: 30,
      pointerActive: false,
    });
  });
});

describe("corner rounding document contract and intent", () => {
  test("keeps legacy shapes without rounding sharp and unchanged", () => {
    const legacy = documentWith({
      id: "box",
      type: "shape",
      shape: "rectangle",
      position: { x: 0, y: 0 },
      label: "Legacy",
    });
    expect(documentValidationMessage(legacy)).toBeNull();
    const flow = toFlow(legacy);
    expect(flow.nodes[0]?.data.cornerRounding).toBeUndefined();
    expect(toDocument(flow.nodes, flow.edges, 6)).toEqual(legacy);
    // A slider value of 0 equals a missing legacy field.
    expect(
      nodePropertyIntent(legacy.nodes[0]!, {
        field: "cornerRounding",
        value: 0,
      }),
    ).toBeNull();
  });

  test("accepts valid rounding on rounded shapes and rejects invalid values", () => {
    for (const shape of ["rectangle", "diamond", "parallelogram"] as const) {
      for (const cornerRounding of [0, 1, 50, 100]) {
        const document = documentWith({
          id: "n",
          type: "shape",
          shape,
          position: { x: 0, y: 0 },
          label: "S",
          cornerRounding,
        });
        expect(documentValidationMessage(document)).toBeNull();
        const flow = toFlow(document);
        expect(flow.nodes[0]?.data.cornerRounding).toBe(cornerRounding);
        expect(toDocument(flow.nodes, flow.edges, 6)).toEqual(document);
      }
      for (const cornerRounding of [-1, 101, 1.5, Number.NaN, "50"]) {
        expect(
          documentValidationMessage(
            documentWith({
              id: "n",
              type: "shape",
              shape,
              position: { x: 0, y: 0 },
              label: "S",
              cornerRounding: cornerRounding as never,
            }),
          ),
        ).toContain("Corner rounding must be a whole number");
      }
    }
    const ellipse = documentWith({
      id: "n",
      type: "shape",
      shape: "ellipse",
      position: { x: 0, y: 0 },
      label: "E",
      cornerRounding: 40,
    });
    expect(documentValidationMessage(ellipse)).toBe(
      "Ellipse nodes cannot have corner rounding.",
    );
    const router = documentWith({
      id: "n",
      type: "router",
      position: { x: 0, y: 0 },
      label: "R",
      cornerRounding: 40,
    });
    expect(documentValidationMessage(router)).toBe(
      "Only shape nodes can have corner rounding.",
    );
  });

  test("does not leak rounding into a saved document when switched to Ellipse", () => {
    const rounded = documentWith({
      id: "n",
      type: "shape",
      shape: "diamond",
      position: { x: 0, y: 0 },
      label: "Decision",
      cornerRounding: 60,
      size: { width: 180, height: 110 },
    });
    const target: PropertyTarget = { kind: "node", id: "n" };
    const flow = toFlow(rounded);
    flow.nodes[0]!.selected = true;
    expect(
      nodePropertyIntent(rounded.nodes[0]!, {
        field: "shape",
        value: "ellipse",
      }),
    ).toEqual({
      kind: "node.patch",
      payload: {
        id: "n",
        changes: { shape: "ellipse", cornerRounding: null },
      },
    });
    const edited = editDiagramProperty(flow, target, {
      field: "shape",
      value: "ellipse",
    });
    expect(edited.nodes[0]?.data.cornerRounding).toBeUndefined();
    const saved = toDocument(edited.nodes, edited.edges, 6);
    expect(saved.nodes[0]).toEqual({
      id: "n",
      type: "shape",
      shape: "ellipse",
      position: { x: 0, y: 0 },
      label: "Decision",
      size: { width: 180, height: 110 },
    });
    expect(documentValidationMessage(saved)).toBeNull();

    // Serialization also omits any stray rounding data on an ellipse.
    const stray = toFlow(saved);
    stray.nodes[0]!.data.cornerRounding = 70;
    expect(toDocument(stray.nodes, stray.edges, 6)).toEqual(saved);
  });

  test("emits one rounding-only patch and rejects unsupported nodes", () => {
    const node = {
      id: "n",
      type: "shape" as const,
      shape: "parallelogram" as const,
      position: { x: 0, y: 0 },
      label: "Input",
      colorToken: "#12A4D9",
      size: { width: 200, height: 80 },
      cornerRounding: 20,
    };
    expect(
      nodePropertyIntent(node, { field: "cornerRounding", value: 65 }),
    ).toEqual({
      kind: "node.patch",
      payload: { id: "n", changes: { cornerRounding: 65 } },
    });
    expect(
      nodePropertyIntent(node, { field: "cornerRounding", value: 20 }),
    ).toBeNull();
    expect(
      nodePropertyIntent(node, { field: "cornerRounding", value: 101 }),
    ).toBeNull();
    const legacyNode: DiagramNode = { ...node };
    delete legacyNode.cornerRounding;
    expect(
      nodePropertyIntent(
        { ...legacyNode, shape: "ellipse" },
        { field: "cornerRounding", value: 30 },
      ),
    ).toBeNull();
    expect(
      nodePropertyIntent(
        {
          id: "r",
          type: "router",
          position: { x: 0, y: 0 },
          label: "R",
        },
        { field: "cornerRounding", value: 30 },
      ),
    ).toBeNull();

    const flow = toFlow(documentWith(legacyNode));
    flow.nodes[0]!.selected = true;
    const edited = editDiagramProperty(
      flow,
      { kind: "node", id: "n" },
      { field: "cornerRounding", value: 30 },
    );
    expect(toDocument(edited.nodes, edited.edges, 6).nodes[0]).toMatchObject({
      cornerRounding: 30,
      label: "Input",
      size: { width: 200, height: 80 },
      colorToken: "#12A4D9",
      shape: "parallelogram",
    });
  });
});

describe("corner rounding realtime boundary and live model", () => {
  test("parses valid rounded shapes and rejects invalid rounding patches", () => {
    const create = parseDiagramOperationValue({
      opId: "create-diamond",
      kind: "node.create",
      payload: {
        node: {
          id: "n-diamond",
          type: "shape",
          shape: "diamond",
          position: { x: 0, y: 0 },
          label: "Decision",
          cornerRounding: 50,
        },
      },
    });
    expect(create).not.toBeNull();
    expect(
      parseDiagramOperationValue({
        opId: "round-patch",
        kind: "node.patch",
        payload: { id: "n-diamond", changes: { cornerRounding: 80 } },
      }),
    ).not.toBeNull();
    expect(
      parseDiagramOperationValue({
        opId: "clear-patch",
        kind: "node.patch",
        payload: { id: "n-diamond", changes: { cornerRounding: null } },
      }),
    ).not.toBeNull();
    for (const operation of [
      {
        opId: "bad-create",
        kind: "node.create",
        payload: {
          node: {
            id: "n-ellipse",
            type: "shape",
            shape: "ellipse",
            position: { x: 0, y: 0 },
            label: "Ellipse",
            cornerRounding: 10,
          },
        },
      },
      {
        opId: "bad-range",
        kind: "node.patch",
        payload: { id: "n-diamond", changes: { cornerRounding: 101 } },
      },
      {
        opId: "bad-fraction",
        kind: "node.patch",
        payload: { id: "n-diamond", changes: { cornerRounding: 1.5 } },
      },
    ]) {
      expect(parseDiagramOperationValue(operation)).toBeNull();
    }
  });

  test("applies live rounding patches without overwriting labels or size and clears for Ellipse", () => {
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 3,
      nodes: [
        {
          id: "n",
          type: "shape",
          shape: "parallelogram",
          position: { x: 10, y: 20 },
          label: "Input",
          colorToken: "#12A4D9",
          size: { width: 220, height: 90 },
        },
      ],
      edges: [],
    };
    const rounded = applyConfirmedOperation(document, {
      opId: "round",
      kind: "node.patch",
      payload: { id: "n", changes: { cornerRounding: 70 } },
    });
    expect(rounded?.nodes[0]).toEqual({
      ...document.nodes[0],
      cornerRounding: 70,
    });
    const switched = applyConfirmedOperation(rounded!, {
      opId: "ellipse",
      kind: "node.patch",
      payload: {
        id: "n",
        changes: { shape: "ellipse", cornerRounding: null },
      },
    });
    expect(switched?.nodes[0]).toEqual({
      ...document.nodes[0],
      shape: "ellipse",
    });
    expect("cornerRounding" in switched!.nodes[0]!).toBe(false);
  });
});

describe("corner rounding Properties control", () => {
  test.each(["rectangle", "diamond", "parallelogram"] as const)(
    "shows a labeled accessible range slider for %s",
    (shape) => {
      const markup = renderProperties(
        documentWith({
          id: "n",
          type: "shape",
          shape,
          position: { x: 0, y: 0 },
          label: "S",
          cornerRounding: 40,
        }),
        "n",
      );
      expect(markup).toContain("Corner rounding");
      expect(markup).toContain('type="range"');
      expect(markup).toContain('min="0"');
      expect(markup).toContain('max="100"');
      expect(markup).toContain('step="1"');
      expect(markup).toContain('value="40"');
      expect(markup).toContain("40 / 100");
      expect(markup).toContain('aria-valuetext="40 of 100"');
      expect(markup).toContain("0 is sharp; 100 is fully rounded.");
    },
  );

  test("hides the slider for Ellipse and non-shape nodes", () => {
    const ellipse = renderProperties(
      documentWith({
        id: "n",
        type: "shape",
        shape: "ellipse",
        position: { x: 0, y: 0 },
        label: "E",
      }),
      "n",
    );
    expect(ellipse).not.toContain("Corner rounding");
    expect(ellipse).not.toContain('type="range"');
    const router = renderProperties(
      documentWith({
        id: "n",
        type: "router",
        position: { x: 0, y: 0 },
        label: "R",
      }),
      "n",
    );
    expect(router).not.toContain("Corner rounding");
    expect(router).not.toContain('type="range"');
    const legacy = renderProperties(
      documentWith({
        id: "n",
        type: "shape",
        shape: "rectangle",
        position: { x: 0, y: 0 },
        label: "Legacy",
      }),
      "n",
    );
    expect(legacy).toContain("Corner rounding");
    expect(legacy).toContain('value="0"');
    expect(legacy).toContain("0 / 100");
  });

  test("wires pointer-end and keyboard commits through the existing node property path", () => {
    expect(propertiesSource).toContain("onPointerDown={() => {");
    expect(propertiesSource).toContain("beginRoundingPointer");
    expect(propertiesSource).toContain('window.addEventListener("pointerup"');
    expect(propertiesSource).toContain(
      'window.addEventListener("pointercancel"',
    );
    expect(propertiesSource).toContain("endRoundingPointer");
    expect(propertiesSource).toContain("cancelRoundingPointer");
    expect(propertiesSource).toContain("onRoundingPreview");
    expect(propertiesSource).toContain('field: "cornerRounding"');
    // Preview is local state on the canvas and only one property intent path.
    expect(pageSource).toContain("handleRoundingPreview");
    expect(pageSource).toContain("roundingPreview");
    expect(pageSource).toContain("nodePropertyIntent(node, edit)");
    expect(pageSource).not.toContain("saveDiagram");
    expect(pageSource).not.toContain("PUT");
    expect(nodeSource).toContain("cornerRoundingForNode");
  });
});

describe("rounding in revision comparison", () => {
  test("reports rounding and new shape names while old snapshots stay unchanged", () => {
    const legacy = documentWith({
      id: "n",
      type: "shape",
      shape: "rectangle",
      position: { x: 0, y: 0 },
      label: "S",
    });
    const rounded = documentWith({
      id: "n",
      type: "shape",
      shape: "rectangle",
      position: { x: 0, y: 0 },
      label: "S",
      cornerRounding: 45,
    });
    const comparison = compareRevisionDocuments(legacy, rounded);
    expect(comparison.changed[0]?.fields).toEqual([
      {
        field: "cornerRounding",
        label: "Corner rounding",
        before: "0",
        after: "45",
      },
    ]);
    // Legacy missing value equals explicit 0, so old snapshots compare equal.
    expect(
      compareRevisionDocuments(
        legacy,
        documentWith({
          id: "n",
          type: "shape",
          shape: "rectangle",
          position: { x: 0, y: 0 },
          label: "S",
          cornerRounding: 0,
        }),
      ).identical,
    ).toBe(true);
    const diamond = documentWith({
      id: "n",
      type: "shape",
      shape: "diamond",
      position: { x: 0, y: 0 },
      label: "S",
      cornerRounding: 45,
    });
    expect(
      compareRevisionDocuments(rounded, diamond).changed[0]?.fields,
    ).toEqual([
      {
        field: "shape",
        label: "Shape",
        before: "Rectangle",
        after: "Diamond",
      },
    ]);
    const parallelogram = documentWith({
      id: "n",
      type: "shape",
      shape: "parallelogram",
      position: { x: 0, y: 0 },
      label: "S",
      cornerRounding: 45,
    });
    expect(
      compareRevisionDocuments(diamond, parallelogram).changed[0]?.fields,
    ).toEqual([
      {
        field: "shape",
        label: "Shape",
        before: "Diamond",
        after: "Parallelogram",
      },
    ]);
    const ellipse = documentWith({
      id: "n",
      type: "shape",
      shape: "ellipse",
      position: { x: 0, y: 0 },
      label: "S",
    });
    expect(
      compareRevisionDocuments(rounded, ellipse).changed[0]?.fields.map(
        (field) => field.field,
      ),
    ).toEqual(["shape", "cornerRounding"]);
    expect(legacy).toEqual(legacy);
  });
});
