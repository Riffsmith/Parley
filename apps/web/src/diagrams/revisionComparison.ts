import {
  diagramEdgeDefaults,
  diagramLimits,
  type DiagramDocument,
  type DiagramEdge,
  type DiagramNode,
  type DiagramNodeType,
} from "@parley/shared";
import { edgeArrowheadLabel } from "./edgeArrowheads.ts";
import { bendPointsComparisonLabel, bendPointsEqual } from "./edgeRoute.ts";

/**
 * Pure two-revision element comparison for the revision history UI (S9B).
 * No React, DOM, fetch or API imports: it consumes two plain diagram
 * documents and returns plain data the Compare view renders.
 *
 * Direction is always `before` -> `after`. Elements match by stable id
 * within nodes and within edges, never by array index, so array reordering
 * alone produces no differences. Document `version`/`schemaVersion` and any
 * UI-only extra properties are ignored; only supported element fields count.
 */

export type RevisionElementKind = "node" | "edge";
export type RevisionChangeType = "added" | "removed" | "changed";

export type RevisionFieldDifference = {
  /** Stable comparison key for the changed field. */
  field: string;
  /** Human label for the field, for example "Start arrowhead". */
  label: string;
  /** Human-readable before value. */
  before: string;
  /** Human-readable after value. */
  after: string;
};

export type RevisionElementDifference = {
  kind: RevisionElementKind;
  id: string;
  change: RevisionChangeType;
  /**
   * Human-readable element name for list rows. Nodes use their label when
   * non-empty, else `Unlabeled ${type display name lowercased}` (for example
   * "Unlabeled router"); edges use their label when non-empty, else
   * "Unlabeled connection". Added/changed rows name the element from the
   * after document; removed rows name it from the before document.
   */
  name: string;
  /** Empty for added/removed; a fixed-order list of differences for changed. */
  fields: RevisionFieldDifference[];
};

export type RevisionComparison = {
  added: RevisionElementDifference[];
  removed: RevisionElementDifference[];
  changed: RevisionElementDifference[];
  counts: { added: number; removed: number; changed: number };
  identical: boolean;
};

// Mirrors the stencil names in ./stencils.ts and the interaction spec, kept
// local so this module stays dependency-free. Unknown types display verbatim.
const NODE_TYPE_LABELS: Readonly<Record<string, string>> = {
  shape: "Shape",
  text: "Text",
  router: "Router",
  switch: "Switch",
  firewall: "Firewall",
  server: "Server",
  database: "Database",
  "api-service": "API service",
  client: "Client",
  "load-balancer": "Load balancer",
  component: "Component",
  queue: "Queue",
  worker: "Worker",
};

const DEFAULT_COLOR_LABEL = "Default";

// Mirrors propertyColors in ./properties.ts (its "" key maps to the same
// "Default" this module uses for an absent token). Unknown tokens display
// verbatim so an unfamiliar token still reads clearly.
const COLOR_TOKEN_LABELS: Readonly<Record<string, string>> = {
  "": DEFAULT_COLOR_LABEL,
  accent: "Blue",
  success: "Green",
  warning: "Amber",
  danger: "Red",
  "text-secondary": "Slate",
};

const SHAPE_LABELS: Readonly<Record<string, string>> = {
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  parallelogram: "Parallelogram",
};

function nodeTypeLabel(type: DiagramNodeType): string {
  return NODE_TYPE_LABELS[type] ?? type;
}

function colorTokenLabel(token: string | undefined): string {
  if (token === undefined) {
    return DEFAULT_COLOR_LABEL;
  }
  return COLOR_TOKEN_LABELS[token] ?? token;
}

function fillLabel(fill: DiagramNode["fill"]): string {
  return fill === "none" ? "None" : `Solid (${colorTokenLabel(fill)})`;
}

function positionLabel(position: DiagramNode["position"]): string {
  return `(${position.x}, ${position.y})`;
}

/** Legacy nodes without a stored size render at the shared default box. */
function normalizedSize(node: DiagramNode): { width: number; height: number } {
  return (
    node.size ?? {
      width: diagramLimits.nodeDefaultWidth,
      height: diagramLimits.nodeDefaultHeight,
    }
  );
}

function sizeLabel(size: { width: number; height: number }): string {
  return `${size.width} × ${size.height}`;
}

/**
 * Shape variant normalized the way the document contract treats it: a shape
 * node without an explicit variant is a rectangle. Non-shape nodes never
 * carry a variant, so their normalized value stays undefined ("None").
 */
function normalizedShape(node: DiagramNode): string | undefined {
  if (node.type === "shape") {
    return node.shape ?? "rectangle";
  }
  return node.shape;
}

function shapeLabel(shape: string | undefined): string {
  if (shape === undefined) {
    return "None";
  }
  return SHAPE_LABELS[shape] ?? shape;
}

/** Rounded shapes without a stored value keep the legacy sharp 0 look. */
function normalizedRounding(node: DiagramNode): number | undefined {
  if (node.type !== "shape") {
    return undefined;
  }
  const shape = node.shape ?? "rectangle";
  return shape === "ellipse" ? 0 : (node.cornerRounding ?? 0);
}

function roundingLabel(value: number | undefined): string {
  return value === undefined ? "None" : String(value);
}

function labelValue(label: string): string {
  return label === "" ? "(empty)" : label;
}

/**
 * Endpoint display for a node id from one side's document: the referenced
 * node's label plus its id, "Unlabeled (id)" when its label is empty, or the
 * bare id when no node with that id exists on that side.
 */
function endpointLabel(
  id: string,
  nodes: ReadonlyMap<string, DiagramNode>,
): string {
  const node = nodes.get(id);
  if (node === undefined) {
    return id;
  }
  return `${labelValue(node.label)} (${node.id})`;
}

/**
 * Deterministic list order: nodes before edges, then ascending id using
 * locale-independent code-unit comparison.
 */
function compareElements(
  a: RevisionElementDifference,
  b: RevisionElementDifference,
): number {
  if (a.kind !== b.kind) {
    return a.kind === "node" ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function elementName(node: DiagramNode): string {
  if (node.label !== "") {
    return node.label;
  }
  return `Unlabeled ${nodeTypeLabel(node.type).toLowerCase()}`;
}

function edgeName(edge: DiagramEdge): string {
  return edge.label !== undefined && edge.label !== ""
    ? edge.label
    : "Unlabeled connection";
}

function diffNode(
  before: DiagramNode,
  after: DiagramNode,
): RevisionFieldDifference[] {
  const fields: RevisionFieldDifference[] = [];
  if (before.type !== after.type) {
    fields.push({
      field: "type",
      label: "Type",
      before: nodeTypeLabel(before.type),
      after: nodeTypeLabel(after.type),
    });
  }
  if (before.label !== after.label) {
    fields.push({
      field: "label",
      label: "Label",
      before: labelValue(before.label),
      after: labelValue(after.label),
    });
  }
  if (
    before.position.x !== after.position.x ||
    before.position.y !== after.position.y
  ) {
    fields.push({
      field: "position",
      label: "Position",
      before: positionLabel(before.position),
      after: positionLabel(after.position),
    });
  }
  const beforeSize = normalizedSize(before);
  const afterSize = normalizedSize(after);
  if (
    beforeSize.width !== afterSize.width ||
    beforeSize.height !== afterSize.height
  ) {
    fields.push({
      field: "size",
      label: "Size",
      before: sizeLabel(beforeSize),
      after: sizeLabel(afterSize),
    });
  }
  const beforeShape = normalizedShape(before);
  const afterShape = normalizedShape(after);
  if (beforeShape !== afterShape) {
    fields.push({
      field: "shape",
      label: "Shape",
      before: shapeLabel(beforeShape),
      after: shapeLabel(afterShape),
    });
  }
  if (before.colorToken !== after.colorToken) {
    fields.push({
      field: "color",
      label: "Color",
      before: colorTokenLabel(before.colorToken),
      after: colorTokenLabel(after.colorToken),
    });
  }
  if (before.type === "shape" && after.type === "shape") {
    if (before.fill !== after.fill) {
      fields.push({
        field: "fill",
        label: "Fill",
        before: fillLabel(before.fill),
        after: fillLabel(after.fill),
      });
    }
    const beforeRounding = normalizedRounding(before);
    const afterRounding = normalizedRounding(after);
    if (beforeRounding !== afterRounding) {
      fields.push({
        field: "cornerRounding",
        label: "Corner rounding",
        before: roundingLabel(beforeRounding),
        after: roundingLabel(afterRounding),
      });
    }
  }
  return fields;
}

function diffEdge(
  before: DiagramEdge,
  after: DiagramEdge,
  beforeNodes: ReadonlyMap<string, DiagramNode>,
  afterNodes: ReadonlyMap<string, DiagramNode>,
): RevisionFieldDifference[] {
  const fields: RevisionFieldDifference[] = [];
  if (before.source !== after.source) {
    fields.push({
      field: "source",
      label: "Source",
      before: endpointLabel(before.source, beforeNodes),
      after: endpointLabel(after.source, afterNodes),
    });
  }
  if (before.target !== after.target) {
    fields.push({
      field: "target",
      label: "Target",
      before: endpointLabel(before.target, beforeNodes),
      after: endpointLabel(after.target, afterNodes),
    });
  }
  for (const [field, label] of [
    ["sourceSide", "Source side"],
    ["targetSide", "Target side"],
  ] as const) {
    const beforeSide = before[field] ?? diagramEdgeDefaults[field];
    const afterSide = after[field] ?? diagramEdgeDefaults[field];
    if (beforeSide !== afterSide) {
      fields.push({
        field,
        label,
        before: beforeSide === "left" ? "Left" : "Right",
        after: afterSide === "left" ? "Left" : "Right",
      });
    }
  }
  // An absent edge label and an empty string are the same value.
  const beforeLabel = before.label ?? "";
  const afterLabel = after.label ?? "";
  if (beforeLabel !== afterLabel) {
    fields.push({
      field: "label",
      label: "Label",
      before: labelValue(beforeLabel),
      after: labelValue(afterLabel),
    });
  }
  if (before.colorToken !== after.colorToken) {
    fields.push({
      field: "color",
      label: "Color",
      before: colorTokenLabel(before.colorToken),
      after: colorTokenLabel(after.colorToken),
    });
  }
  const beforeStart = before.startArrowhead ?? "none";
  const afterStart = after.startArrowhead ?? "none";
  if (beforeStart !== afterStart) {
    fields.push({
      field: "startArrowhead",
      label: "Start arrowhead",
      before: edgeArrowheadLabel(beforeStart),
      after: edgeArrowheadLabel(afterStart),
    });
  }
  const beforeEnd = before.endArrowhead ?? "none";
  const afterEnd = after.endArrowhead ?? "none";
  if (beforeEnd !== afterEnd) {
    fields.push({
      field: "endArrowhead",
      label: "End arrowhead",
      before: edgeArrowheadLabel(beforeEnd),
      after: edgeArrowheadLabel(afterEnd),
    });
  }
  if (!bendPointsEqual(before.bendPoints, after.bendPoints)) {
    fields.push({
      field: "bendPoints",
      label: "Bend points",
      before: bendPointsComparisonLabel(before.bendPoints),
      after: bendPointsComparisonLabel(after.bendPoints),
    });
  }
  return fields;
}

/**
 * Compares two diagram documents element by element. The result is
 * deterministic: every list is ordered nodes before edges, then ascending id
 * by code-unit comparison, regardless of the input array orders. Inputs are
 * never mutated.
 */
export function compareRevisionDocuments(
  before: DiagramDocument,
  after: DiagramDocument,
): RevisionComparison {
  const added: RevisionElementDifference[] = [];
  const removed: RevisionElementDifference[] = [];
  const changed: RevisionElementDifference[] = [];

  const beforeNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const afterNodes = new Map(after.nodes.map((node) => [node.id, node]));
  const beforeEdges = new Map(before.edges.map((edge) => [edge.id, edge]));
  const afterEdges = new Map(after.edges.map((edge) => [edge.id, edge]));

  for (const node of before.nodes) {
    const counterpart = afterNodes.get(node.id);
    if (counterpart === undefined) {
      removed.push({
        kind: "node",
        id: node.id,
        change: "removed",
        name: elementName(node),
        fields: [],
      });
      continue;
    }
    const fields = diffNode(node, counterpart);
    if (fields.length > 0) {
      changed.push({
        kind: "node",
        id: node.id,
        change: "changed",
        name: elementName(counterpart),
        fields,
      });
    }
  }
  for (const node of after.nodes) {
    if (!beforeNodes.has(node.id)) {
      added.push({
        kind: "node",
        id: node.id,
        change: "added",
        name: elementName(node),
        fields: [],
      });
    }
  }

  for (const edge of before.edges) {
    const counterpart = afterEdges.get(edge.id);
    if (counterpart === undefined) {
      removed.push({
        kind: "edge",
        id: edge.id,
        change: "removed",
        name: edgeName(edge),
        fields: [],
      });
      continue;
    }
    const fields = diffEdge(edge, counterpart, beforeNodes, afterNodes);
    if (fields.length > 0) {
      changed.push({
        kind: "edge",
        id: edge.id,
        change: "changed",
        name: edgeName(counterpart),
        fields,
      });
    }
  }
  for (const edge of after.edges) {
    if (!beforeEdges.has(edge.id)) {
      added.push({
        kind: "edge",
        id: edge.id,
        change: "added",
        name: edgeName(edge),
        fields: [],
      });
    }
  }

  added.sort(compareElements);
  removed.sort(compareElements);
  changed.sort(compareElements);

  const counts = {
    added: added.length,
    removed: removed.length,
    changed: changed.length,
  };
  return {
    added,
    removed,
    changed,
    counts,
    identical:
      added.length === 0 && removed.length === 0 && changed.length === 0,
  };
}
