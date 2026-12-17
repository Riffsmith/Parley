import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { diagramLimits, type DiagramNode } from "@parley/shared";
import {
  defaultNodeSize,
  isNodeGeometryInBounds,
  nodeResizeIntent,
  nodeSizeOf,
} from "./nodeResize.ts";

const legacyNode: DiagramNode = {
  id: "node-server",
  type: "server",
  position: { x: 100, y: 50 },
  label: "Backend",
  colorToken: "accent",
};

describe("node resize geometry", () => {
  test("gives legacy nodes the shared default size", () => {
    expect(defaultNodeSize).toEqual({ width: 160, height: 56 });
    expect(nodeSizeOf(legacyNode)).toEqual(defaultNodeSize);
    expect(nodeSizeOf({ size: { width: 240, height: 96 } })).toEqual({
      width: 240,
      height: 96,
    });
  });

  test("checks finite positions and bounded sizes", () => {
    expect(
      isNodeGeometryInBounds({
        position: { x: -500, y: 400 },
        size: {
          width: diagramLimits.nodeMinWidth,
          height: diagramLimits.nodeMaxHeight,
        },
      }),
    ).toBe(true);
    for (const geometry of [
      {
        position: { x: diagramLimits.coordinateLimit + 1, y: 0 },
        size: defaultNodeSize,
      },
      {
        position: { x: 0, y: Number.NaN },
        size: defaultNodeSize,
      },
      {
        position: { x: 0, y: 0 },
        size: { width: diagramLimits.nodeMinWidth - 1, height: 56 },
      },
      {
        position: { x: 0, y: 0 },
        size: { width: 160, height: diagramLimits.nodeMaxHeight + 1 },
      },
    ]) {
      expect(isNodeGeometryInBounds(geometry)).toBe(false);
    }
  });

  test("commits one geometry-only patch and omits an unchanged position", () => {
    expect(
      nodeResizeIntent(legacyNode, {
        position: { x: 100, y: 50 },
        size: defaultNodeSize,
      }),
    ).toBeNull();

    expect(
      nodeResizeIntent(legacyNode, {
        position: { x: 100, y: 50 },
        size: { width: 240, height: 96 },
      }),
    ).toEqual({
      kind: "node.patch",
      payload: {
        id: "node-server",
        changes: { size: { width: 240, height: 96 } },
      },
    });

    expect(
      nodeResizeIntent(legacyNode, {
        position: { x: 60, y: 30 },
        size: { width: 200, height: 76 },
      }),
    ).toEqual({
      kind: "node.patch",
      payload: {
        id: "node-server",
        changes: {
          position: { x: 60, y: 30 },
          size: { width: 200, height: 76 },
        },
      },
    });
  });

  test("wires corner handles only into the editable live canvas", () => {
    const nodeSource = readFileSync(
      fileURLToPath(new URL("./ParleyCanvasNode.tsx", import.meta.url)),
      "utf8",
    );
    expect(nodeSource).toContain("resizeContext?.canResize ?? false");
    expect(nodeSource).toContain("canResize && resizeContext");
    expect(nodeSource).toContain("NodeResizeControl");

    const previewSource = readFileSync(
      fileURLToPath(new URL("./DiagramRevisionPreview.tsx", import.meta.url)),
      "utf8",
    );
    expect(previewSource).not.toContain("NodeResizeContext");

    const pageSource = readFileSync(
      fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
      "utf8",
    );
    expect(pageSource).toContain(
      "canResize: canEdit && previewRevision === null",
    );
    expect(pageSource).toContain("previewRevision !== null");
  });

  test("keeps unrelated fields out and rejects invalid geometry", () => {
    const intent = nodeResizeIntent(legacyNode, {
      position: { x: 60, y: 30 },
      size: { width: 200, height: 76 },
    });
    expect(intent).not.toBeNull();
    if (intent?.kind === "node.patch") {
      expect(Object.keys(intent.payload.changes).sort()).toEqual([
        "position",
        "size",
      ]);
    }
    expect(
      nodeResizeIntent(legacyNode, {
        position: { x: 0, y: 0 },
        size: { width: diagramLimits.nodeMinWidth - 1, height: 80 },
      }),
    ).toBeNull();
    expect(
      nodeResizeIntent(legacyNode, {
        position: { x: 0, y: 0 },
        size: { width: 200, height: Number.POSITIVE_INFINITY },
      }),
    ).toBeNull();
    expect(
      nodeResizeIntent(legacyNode, {
        position: { x: -diagramLimits.coordinateLimit - 1, y: 0 },
        size: { width: 200, height: 80 },
      }),
    ).toBeNull();
  });
});
