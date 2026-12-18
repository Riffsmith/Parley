import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  isShapeFill,
  shapeFillPresets,
  type DiagramDocument,
  type DiagramNode,
} from "@parley/shared";
import { describe, expect, test } from "vitest";
import { parseDiagramOperationValue } from "../realtime/messages.ts";
import {
  documentValidationMessage,
  shapeFillPaint,
  toDocument,
  toFlow,
  type ParleyNode,
} from "./document.ts";
import { nodePropertyIntent } from "./intents.ts";
import { propertyColors } from "./properties.ts";
import { compareRevisionDocuments } from "./revisionComparison.ts";

const outer: DiagramNode = {
  id: "outer",
  type: "shape",
  shape: "rectangle",
  label: "Outer",
  position: { x: 0, y: 0 },
  size: { width: 240, height: 150 },
  colorToken: "danger",
  cornerRounding: 40,
};
const inner: DiagramNode = {
  ...outer,
  id: "inner",
  label: "Inner",
  position: { x: 60, y: 40 },
  size: { width: 100, height: 50 },
};
const document: DiagramDocument = {
  schemaVersion: 1,
  version: 2,
  nodes: [outer, inner],
  edges: [],
};

describe("shape fills and stacking", () => {
  test("the live canvas preserves React Flow paint order for either selection", () => {
    const page = readFileSync(
      new URL("../pages/DiagramEditorPage.tsx", import.meta.url),
      "utf8",
    );
    expect(page).toContain("elevateNodesOnSelect={false}");
    const require = createRequire(import.meta.url);
    const requireFromFlow = createRequire(require.resolve("@xyflow/react"));
    // Exercise the installed React Flow stack calculation without a DOM.
    const { adoptUserNodes } = requireFromFlow("@xyflow/system") as {
      adoptUserNodes(
        nodes: ParleyNode[],
        lookup: Map<string, { internals: { z: number } }>,
        parents: Map<never, never>,
        options: { elevateNodesOnSelect: boolean },
      ): void;
    };
    for (const selected of [undefined, outer.id, inner.id]) {
      const { nodes, edges } = toFlow(document);
      const selectable = nodes.map((node) => ({
        ...node,
        selected: node.id === selected,
      }));
      const lookup = new Map<string, { internals: { z: number } }>();
      adoptUserNodes(selectable, lookup, new Map<never, never>(), {
        elevateNodesOnSelect: false,
      });
      expect([...lookup.keys()]).toEqual(["outer", "inner"]);
      expect([...lookup.values()].map(({ internals }) => internals.z)).toEqual([
        0, 0,
      ]);
      expect(toDocument(selectable, edges, document.version)).toEqual(document);
    }
  });

  test("None remains transparent and retains outline hit targets for all geometric shapes", () => {
    expect(shapeFillPaint(undefined)).toBe("var(--color-surface-panel)");
    expect(shapeFillPaint("none")).toBe("none");
    expect(shapeFillPaint("#12A4D9")).toBe("#12A4D9");
    expect(shapeFillPaint("success")).toBe("var(--color-success)");
    for (const shape of [
      "rectangle",
      "ellipse",
      "diamond",
      "parallelogram",
    ] as const) {
      const node: DiagramNode = { ...inner, shape, fill: "none" };
      delete node.cornerRounding;
      const withFill = { ...document, nodes: [node] };
      expect(documentValidationMessage(withFill)).toBeNull();
      const { nodes, edges } = toFlow(withFill);
      expect(nodes[0]?.style?.pointerEvents).toBe("none");
      expect(toDocument(nodes, edges, document.version)).toEqual(withFill);
    }
    const renderer = readFileSync(
      new URL("./ParleyCanvasNode.tsx", import.meta.url),
      "utf8",
    );
    const css = readFileSync(
      new URL("../styles/index.css", import.meta.url),
      "utf8",
    );
    expect(renderer).toMatch(/unfilled\s*\? "transparent"\s*:\s*fill/);
    expect(renderer).toContain("parley-unfilled-shape-stroke");
    expect(renderer).toContain("<ViewportPortal>");
    expect(css).toMatch(
      /\.parley-unfilled-shape-stroke\s*\{\s*pointer-events: stroke/,
    );
  });

  test("realtime and local intents reject invalid values and keep fill patches narrow", () => {
    expect(shapeFillPresets).toEqual(
      Object.keys(propertyColors).filter(Boolean),
    );
    for (const fill of [
      "#aabbcc",
      "#11223344",
      "#112233\n",
      "transparent",
      "rgb(1 2 3)",
      "legacy-blue",
      "",
      {},
      true,
    ]) {
      expect(isShapeFill(fill), String(fill)).toBe(false);
      expect(
        parseDiagramOperationValue({
          opId: "bad-fill",
          kind: "node.patch",
          payload: { id: outer.id, changes: { fill } },
        }),
        String(fill),
      ).toBeNull();
    }
    expect(
      nodePropertyIntent(outer, { field: "fill", value: null }),
    ).toBeNull();
    expect(
      nodePropertyIntent(
        { id: outer.id, label: "", position: outer.position, type: "text" },
        { field: "fill", value: "accent" },
      ),
    ).toBeNull();
    const intent = nodePropertyIntent(outer, {
      field: "fill",
      value: "#12A4D9",
    });
    expect(intent).toEqual({
      kind: "node.patch",
      payload: { id: outer.id, changes: { fill: "#12A4D9" } },
    });
    expect(parseDiagramOperationValue({ ...intent, opId: "fill" })).toEqual({
      ...intent,
      opId: "fill",
    });
  });

  test("comparison reports fill while legacy documents have a solid Default", () => {
    const after: DiagramDocument = {
      ...document,
      nodes: [{ ...outer, fill: "none" }, inner],
    };
    expect(
      compareRevisionDocuments(document, after).changed[0]?.fields,
    ).toEqual([
      {
        field: "fill",
        label: "Fill",
        before: "Solid (Default)",
        after: "None",
      },
    ]);
    expect(
      compareRevisionDocuments(after, document).changed[0]?.fields[0]?.after,
    ).toBe("Solid (Default)");
  });
});
