import { isShapeFill } from "@parley/shared";
import type {
  DiagramBendPoint,
  DiagramEdge,
  DiagramNode,
} from "@parley/shared";
import type { DiagramOperationInput } from "../realtime/index.ts";
import type { ParleyEdge, ParleyNode } from "./document.ts";
import {
  isNodeBorderColorValue,
  propertyColors,
  type PropertyEdit,
} from "./properties.ts";
import { isEdgeArrowhead } from "./edgeArrowheads.ts";
import {
  bendPointsEqual,
  cloneBendPoints,
  isValidBendPoints,
} from "./edgeRoute.ts";
import {
  isValidCornerRounding,
  supportsCornerRounding,
} from "./shapeGeometry.ts";

/**
 * Pure mapping from editor actions to the seven S5A operation intents. The
 * realtime controller owns operation IDs, ordering and transmission; these
 * helpers keep intent construction deterministic and independently testable.
 */

export function nodeCreateIntent(node: DiagramNode): DiagramOperationInput {
  return { kind: "node.create", payload: { node } };
}

export function edgeCreateIntent(edge: DiagramEdge): DiagramOperationInput {
  return { kind: "edge.create", payload: { edge } };
}

/**
 * Builds one move per changed node in document order. Callers use final drag
 * positions, never intermediate pointer positions.
 */
export function moveIntents(
  nodes: readonly DiagramNode[],
  positions: ReadonlyMap<string, { x: number; y: number }>,
): DiagramOperationInput[] {
  const intents: DiagramOperationInput[] = [];
  for (const node of nodes) {
    const next = positions.get(node.id);
    if (!next) {
      continue;
    }
    if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) {
      continue;
    }
    if (next.x === node.position.x && next.y === node.position.y) {
      continue;
    }
    intents.push({
      kind: "node.move",
      payload: { id: node.id, position: { x: next.x, y: next.y } },
    });
  }
  return intents;
}

/**
 * Orders multi-selection deletion deterministically: selected nodes first in
 * document order, then selected edges whose endpoints still exist. Edges
 * incident to a deleted node are omitted because node.delete removes them
 * atomically on the server and on peers.
 */
export function deletionIntents(
  nodes: readonly Pick<ParleyNode, "id">[],
  edges: readonly Pick<ParleyEdge, "id" | "source" | "target">[],
  selectedNodeIds: ReadonlySet<string>,
  selectedEdgeIds: ReadonlySet<string>,
): DiagramOperationInput[] {
  const deletedNodeIds = new Set<string>();
  const intents: DiagramOperationInput[] = [];
  for (const node of nodes) {
    if (selectedNodeIds.has(node.id)) {
      deletedNodeIds.add(node.id);
      intents.push({ kind: "node.delete", payload: { id: node.id } });
    }
  }
  for (const edge of edges) {
    if (
      selectedEdgeIds.has(edge.id) &&
      !deletedNodeIds.has(edge.source) &&
      !deletedNodeIds.has(edge.target)
    ) {
      intents.push({ kind: "edge.delete", payload: { id: edge.id } });
    }
  }
  return intents;
}

export function nodePropertyIntent(
  node: DiagramNode,
  edit: PropertyEdit,
): DiagramOperationInput | null {
  if (edit.field === "label") {
    if (edit.value === node.label) {
      return null;
    }
    return {
      kind: "node.patch",
      payload: { id: node.id, changes: { label: edit.value } },
    };
  }
  if (edit.field === "bendPoints") {
    return null;
  }
  if (edit.field === "fill") {
    if (
      node.type !== "shape" ||
      (edit.value !== null && !isShapeFill(edit.value)) ||
      (node.fill ?? null) === edit.value
    )
      return null;
    return {
      kind: "node.patch",
      payload: { id: node.id, changes: { fill: edit.value } },
    };
  }
  if (edit.field === "shape") {
    if (node.type !== "shape" || node.shape === edit.value) {
      return null;
    }
    const changes: {
      shape: NonNullable<DiagramNode["shape"]>;
      cornerRounding?: null;
    } = { shape: edit.value };
    if (edit.value === "ellipse" && node.cornerRounding !== undefined) {
      changes.cornerRounding = null;
    }
    return {
      kind: "node.patch",
      payload: { id: node.id, changes },
    };
  }
  if (edit.field === "cornerRounding") {
    if (
      node.type !== "shape" ||
      !supportsCornerRounding(node.shape ?? "rectangle") ||
      !isValidCornerRounding(edit.value) ||
      (node.cornerRounding ?? 0) === edit.value
    ) {
      return null;
    }
    return {
      kind: "node.patch",
      payload: { id: node.id, changes: { cornerRounding: edit.value } },
    };
  }
  if (
    node.type === "text" ||
    (node.colorToken ?? "") === edit.value ||
    !isNodeBorderColorValue(edit.value)
  ) {
    return null;
  }
  const changes: { colorToken: string | null } =
    edit.value === "" ? { colorToken: null } : { colorToken: edit.value };
  return { kind: "node.patch", payload: { id: node.id, changes } };
}

/**
 * Builds one route-only edge patch. Omitted fields (label, color, arrowheads,
 * endpoints and sides) are never included; an empty route clears them.
 */
export function edgeBendPointsIntent(
  edge: DiagramEdge,
  next: readonly DiagramBendPoint[] | null,
): DiagramOperationInput | null {
  const current = edge.bendPoints ?? [];
  if (next === null) {
    if (current.length === 0) {
      return null;
    }
    return {
      kind: "edge.patch",
      payload: { id: edge.id, changes: { bendPoints: null } },
    };
  }
  if (!isValidBendPoints(next)) {
    return null;
  }
  if (bendPointsEqual(current, next)) {
    return null;
  }
  return {
    kind: "edge.patch",
    payload: {
      id: edge.id,
      changes: { bendPoints: cloneBendPoints(next) },
    },
  };
}

export function edgePropertyIntent(
  edge: DiagramEdge,
  edit: PropertyEdit,
): DiagramOperationInput | null {
  if (
    edit.field === "shape" ||
    edit.field === "cornerRounding" ||
    edit.field === "fill"
  ) {
    return null;
  }
  if (edit.field === "bendPoints") {
    return edgeBendPointsIntent(edge, edit.value);
  }
  if (edit.field === "startArrowhead" || edit.field === "endArrowhead") {
    if (!isEdgeArrowhead(edit.value)) {
      return null;
    }
    if ((edge[edit.field] ?? "none") === edit.value) {
      return null;
    }
    const changes =
      edit.field === "startArrowhead"
        ? { startArrowhead: edit.value === "none" ? null : edit.value }
        : { endArrowhead: edit.value === "none" ? null : edit.value };
    return {
      kind: "edge.patch",
      payload: { id: edge.id, changes },
    };
  }
  if (edit.field === "label") {
    const current = edge.label ?? "";
    if (current === edit.value) {
      return null;
    }
    return {
      kind: "edge.patch",
      payload: {
        id: edge.id,
        changes: { label: edit.value === "" ? null : edit.value },
      },
    };
  }
  if (
    !Object.hasOwn(propertyColors, edit.value) ||
    (edge.colorToken ?? "") === edit.value
  ) {
    return null;
  }
  return {
    kind: "edge.patch",
    payload: {
      id: edge.id,
      changes: {
        colorToken: edit.value === "" ? null : edit.value,
      },
    },
  };
}
