import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { diagramLimits, type DiagramDocument } from "@parley/shared";
import { documentValidationMessage, toDocument, toFlow } from "./document.ts";
import { nodePropertyIntent } from "./intents.ts";
import { editDiagramProperty, type PropertyTarget } from "./properties.ts";
import {
  cornerRoundingForNode,
  isShapeVariant,
  isValidCornerRounding,
  parallelogramInset,
  shapeHandlePositions,
  shapeOutlinePath,
  shapeVariantNames,
  shapeVariants,
  supportsCornerRounding,
} from "./shapeGeometry.ts";
import { createStencilNode, stencils } from "./stencils.ts";

const nodeSource = readFileSync(
  fileURLToPath(new URL("./ParleyCanvasNode.tsx", import.meta.url)),
  "utf8",
);

function pathNumbers(path: string): number[] {
  return [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) =>
    Number(match[0]),
  );
}

describe("shape variants", () => {
  test("exposes four variants with display names and distinct picker icons", () => {
    expect(shapeVariants).toEqual([
      "rectangle",
      "ellipse",
      "diamond",
      "parallelogram",
    ]);
    expect(shapeVariants.map((variant) => shapeVariantNames[variant])).toEqual([
      "Rectangle",
      "Ellipse",
      "Diamond",
      "Parallelogram",
    ]);
    for (const variant of shapeVariants) {
      expect(isShapeVariant(variant)).toBe(true);
    }
    for (const value of ["Diamond", "trapezoid", "", undefined]) {
      expect(isShapeVariant(value)).toBe(false);
    }
    const icons = Object.values(stencils).map((stencil) => stencil.icon);
    expect(new Set(icons).size).toBe(icons.length);
    expect(stencils.diamond.shape).toBe("diamond");
    expect(stencils.parallelogram.shape).toBe("parallelogram");
  });

  test("draws real outlines for every rounded shape and keeps 0 sharp", () => {
    for (const shape of ["rectangle", "diamond", "parallelogram"] as const) {
      const sharp = shapeOutlinePath(shape, { width: 160, height: 56 }, 0);
      const rounded = shapeOutlinePath(shape, { width: 160, height: 56 }, 40);
      expect(sharp.endsWith("Z")).toBe(true);
      expect(sharp).not.toContain("Q");
      expect(rounded).toContain("Q");
      expect(rounded.match(/Q/g)).toHaveLength(4);
    }
    const diamond = shapeOutlinePath("diamond", { width: 160, height: 56 }, 0);
    expect(diamond).toContain("M80 0");
    expect(diamond).toContain("L160 28");
    const parallelogram = shapeOutlinePath(
      "parallelogram",
      { width: 160, height: 56 },
      0,
    );
    const inset = parallelogramInset({ width: 160, height: 56 });
    expect(parallelogram).toContain(`M${inset} 0`);
    expect(nodeSource).toContain("shapeOutlinePath");
    expect(nodeSource).toContain("<svg");
    expect(nodeSource).toContain(
      'stroke={color ?? "var(--color-border-control)"}',
    );
    expect(nodeSource).toContain('vectorEffect="non-scaling-stroke"');
  });

  test("normalizes maximum rounding to small and narrow geometry", () => {
    const sizes = [
      {
        width: diagramLimits.nodeMinWidth,
        height: diagramLimits.nodeMinHeight,
      },
      { width: diagramLimits.nodeMinWidth, height: 600 },
      { width: 600, height: diagramLimits.nodeMinHeight },
    ];
    for (const size of sizes) {
      for (const shape of ["rectangle", "diamond", "parallelogram"] as const) {
        const path = shapeOutlinePath(shape, size, 100);
        expect(path).not.toMatch(/NaN|Infinity|undefined/);
        const numbers = pathNumbers(path);
        expect(numbers.length).toBeGreaterThan(0);
        for (let index = 0; index < numbers.length; index += 2) {
          expect(numbers[index]!).toBeGreaterThanOrEqual(0);
          expect(numbers[index]!).toBeLessThanOrEqual(size.width + 0.001);
          expect(numbers[index + 1]!).toBeGreaterThanOrEqual(0);
          expect(numbers[index + 1]!).toBeLessThanOrEqual(size.height + 0.001);
        }
      }
    }
    expect(
      shapeOutlinePath("parallelogram", { width: 96, height: 44 }, 100),
    ).toContain("Q");
  });

  test("aligns connection handles with the visible outline", () => {
    const size = { width: 200, height: 80 };
    expect(shapeHandlePositions("rectangle", size)).toEqual({
      left: { x: 0, y: 0.5 },
      right: { x: 1, y: 0.5 },
    });
    expect(shapeHandlePositions("diamond", size)).toEqual({
      left: { x: 0, y: 0.5 },
      right: { x: 1, y: 0.5 },
    });
    const inset = parallelogramInset(size);
    const handles = shapeHandlePositions("parallelogram", size);
    expect(handles.left).toEqual({ x: inset / 2 / 200, y: 0.5 });
    expect(handles.right).toEqual({ x: 1 - inset / 2 / 200, y: 0.5 });
    expect(shapeHandlePositions("diamond", size, 100)).toEqual({
      left: { x: 0.125, y: 0.5 },
      right: { x: 0.875, y: 0.5 },
    });
    expect(
      shapeHandlePositions("diamond", { width: 320, height: 60 }, 40),
    ).toEqual({
      left: { x: 0.05, y: 0.5 },
      right: { x: 0.95, y: 0.5 },
    });
  });

  test("validates rounding support and stored values", () => {
    for (const shape of ["rectangle", "diamond", "parallelogram"] as const) {
      expect(supportsCornerRounding(shape)).toBe(true);
    }
    expect(supportsCornerRounding("ellipse")).toBe(false);
    expect(supportsCornerRounding(undefined)).toBe(false);
    for (const value of [0, 1, 50, 100]) {
      expect(isValidCornerRounding(value)).toBe(true);
    }
    for (const value of [-1, 101, 1.5, Number.NaN, "50", null, undefined]) {
      expect(isValidCornerRounding(value)).toBe(false);
    }
    expect(cornerRoundingForNode("diamond", 40)).toBe(40);
    expect(cornerRoundingForNode("diamond", undefined)).toBe(0);
    expect(cornerRoundingForNode("diamond", 101)).toBe(0);
    expect(cornerRoundingForNode("ellipse", 40)).toBe(0);
  });
});

describe("shape variant persistence and switching", () => {
  const document: DiagramDocument = {
    schemaVersion: 1,
    version: 4,
    nodes: [
      {
        id: "decision",
        type: "shape",
        shape: "diamond",
        position: { x: 20, y: 30 },
        label: "Timed out?",
        colorToken: "#12A4D9",
        size: { width: 220, height: 120 },
      },
      {
        id: "input",
        type: "shape",
        shape: "parallelogram",
        position: { x: 260, y: 30 },
        label: "Retry attempt",
        size: { width: 200, height: 80 },
      },
    ],
    edges: [
      {
        id: "yes",
        source: "decision",
        target: "input",
        label: "Yes",
      },
    ],
  };

  test("round-trips Diamond and Parallelogram through the document adapter", () => {
    expect(documentValidationMessage(document)).toBeNull();
    const flow = toFlow(document);
    expect(flow.nodes.map((node) => node.data.shape)).toEqual([
      "diamond",
      "parallelogram",
    ]);
    expect(toDocument(flow.nodes, flow.edges, 4)).toEqual(document);
  });

  test("creates both variants from the palette with shape defaults", () => {
    expect(
      createStencilNode(stencils.diamond, { x: 1, y: 2 }, "n1"),
    ).toMatchObject({ type: "shape", shape: "diamond", label: "" });
    expect(
      createStencilNode(stencils.parallelogram, { x: 1, y: 2 }, "n2"),
    ).toMatchObject({
      type: "shape",
      shape: "parallelogram",
      label: "",
    });
  });

  test("switches shapes without changing ID, label, size, border or connections", () => {
    const target: PropertyTarget = { kind: "node", id: "decision" };
    const flow = toFlow(document);
    for (const shape of ["rectangle", "ellipse", "parallelogram"] as const) {
      const selected = {
        ...flow,
        nodes: flow.nodes.map((node) =>
          node.id === target.id ? { ...node, selected: true } : node,
        ),
      };
      const edited = editDiagramProperty(selected, target, {
        field: "shape",
        value: shape,
      });
      const saved = toDocument(edited.nodes, edited.edges, 4);
      expect(saved.nodes[0]).toEqual({
        ...document.nodes[0],
        shape,
      });
      expect(saved.nodes[1]).toEqual(document.nodes[1]);
      expect(saved.edges).toEqual(document.edges);
      expect(
        nodePropertyIntent(document.nodes[0]!, {
          field: "shape",
          value: shape,
        }),
      ).toEqual({
        kind: "node.patch",
        payload: { id: "decision", changes: { shape } },
      });
    }
  });

  test("rejects unknown switch values and keeps shape edits shape-only", () => {
    const target: PropertyTarget = { kind: "node", id: "decision" };
    const flow = toFlow(document);
    const selected = {
      ...flow,
      nodes: flow.nodes.map((node) =>
        node.id === target.id ? { ...node, selected: true } : node,
      ),
    };
    expect(
      editDiagramProperty(selected, target, {
        field: "shape",
        value: "trapezoid" as never,
      }),
    ).toBe(selected);
    expect(
      nodePropertyIntent(document.nodes[0]!, {
        field: "shape",
        value: "diamond",
      }),
    ).toBeNull();
    expect(
      nodePropertyIntent(
        {
          id: "router",
          type: "router",
          position: { x: 0, y: 0 },
          label: "R",
        },
        { field: "shape", value: "diamond" },
      ),
    ).toBeNull();
  });
});
