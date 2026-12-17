import {
  diagramLimits,
  type DiagramNode,
  type DiagramNodeSize,
} from "@parley/shared";
import type { DiagramOperationInput } from "../realtime/index.ts";

/**
 * Pure geometry rules for corner-drag node resizing. A node stores an optional
 * canonical size; legacy documents without one render and resize from the
 * shared default box. Only position and size are ever committed.
 */

export type NodeGeometry = {
  position: DiagramNode["position"];
  size: DiagramNodeSize;
};

export const defaultNodeSize: DiagramNodeSize = {
  width: diagramLimits.nodeDefaultWidth,
  height: diagramLimits.nodeDefaultHeight,
};

export function nodeSizeOf(node: Pick<DiagramNode, "size">): DiagramNodeSize {
  return node.size === undefined
    ? { ...defaultNodeSize }
    : { width: node.size.width, height: node.size.height };
}

export function isNodeGeometryInBounds(geometry: NodeGeometry): boolean {
  const { position, size } = geometry;
  return (
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Math.abs(position.x) <= diagramLimits.coordinateLimit &&
    Math.abs(position.y) <= diagramLimits.coordinateLimit &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width >= diagramLimits.nodeMinWidth &&
    size.width <= diagramLimits.nodeMaxWidth &&
    size.height >= diagramLimits.nodeMinHeight &&
    size.height <= diagramLimits.nodeMaxHeight
  );
}

/**
 * Builds one node.patch operation for a completed resize. Position is included
 * only when the dragged corner moved the top-left origin (left or top edges);
 * label, shape and color are never included, so unrelated edits survive.
 */
export function nodeResizeIntent(
  node: DiagramNode,
  geometry: NodeGeometry,
): DiagramOperationInput | null {
  if (!isNodeGeometryInBounds(geometry)) {
    return null;
  }
  const currentSize = nodeSizeOf(node);
  const positionChanged =
    geometry.position.x !== node.position.x ||
    geometry.position.y !== node.position.y;
  const sizeChanged =
    geometry.size.width !== currentSize.width ||
    geometry.size.height !== currentSize.height;
  if (!positionChanged && !sizeChanged) {
    return null;
  }
  const changes: {
    position?: DiagramNode["position"];
    size?: DiagramNodeSize;
  } = {};
  if (positionChanged) {
    changes.position = {
      x: geometry.position.x,
      y: geometry.position.y,
    };
  }
  if (sizeChanged) {
    changes.size = {
      width: geometry.size.width,
      height: geometry.size.height,
    };
  }
  return { kind: "node.patch", payload: { id: node.id, changes } };
}
