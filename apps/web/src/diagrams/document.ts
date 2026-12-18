import {
  diagramLimits,
  type DiagramDocument,
  type DiagramEdge,
  type DiagramNode,
  type DiagramNodeSize,
  type DiagramNodeType,
  type DiagramShapeVariant,
} from "@parley/shared";
import type { Edge, Node } from "@xyflow/react";
import { isCanonicalHexColor } from "./borderColor.ts";

/**
 * Browser-side adapter between the persisted v1 diagram document and React
 * Flow's controlled node/edge objects. Only contract fields cross this
 * boundary; selection, dimensions, viewport and other React Flow state stay in
 * the canvas.
 */

export type ParleyNodeData = {
  label: string;
  nodeType: DiagramNodeType;
  shape?: DiagramShapeVariant;
  colorToken?: string;
  size?: DiagramNodeSize;
};

export type ParleyNode = Node<ParleyNodeData, "parley">;

export type ParleyEdgeData = {
  colorToken?: string;
};

export type ParleyEdge = Edge<ParleyEdgeData>;

export type FlowDiagram = {
  nodes: ParleyNode[];
  edges: ParleyEdge[];
};

const NODE_TYPES: ReadonlySet<string> = new Set([
  "shape",
  "text",
  "router",
  "switch",
  "firewall",
  "server",
  "database",
  "api-service",
  "client",
  "load-balancer",
  "component",
]);

const SHAPE_VARIANTS: ReadonlySet<string> = new Set(["rectangle", "ellipse"]);

// Mirrors the v1 color-token rule in the API validation.
const COLOR_TOKEN_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * Simple rendering fallback for a token this build does not know. The token
 * itself is still preserved in the document and in React Flow node/edge data.
 */
const COLOR_TOKENS: Readonly<Record<string, string>> = {
  accent: "var(--color-accent)",
  success: "var(--color-success)",
  warning: "var(--color-warning)",
  danger: "var(--color-danger)",
  "text-secondary": "var(--color-text-secondary)",
};

export function colorForToken(token: string | undefined): string | undefined {
  if (!token || !Object.hasOwn(COLOR_TOKENS, token)) {
    return undefined;
  }
  return COLOR_TOKENS[token];
}

/**
 * Rendering color for a node border: a known preset token or a validated
 * canonical #RRGGBB custom color. Anything else is ignored, so arbitrary
 * stored input is never emitted as CSS.
 */
export function colorForNodeToken(
  token: string | undefined,
): string | undefined {
  const preset = colorForToken(token);
  if (preset !== undefined) {
    return preset;
  }
  return token !== undefined && isCanonicalHexColor(token) ? token : undefined;
}

export function toFlowNode(node: DiagramNode): ParleyNode {
  const data: ParleyNodeData = {
    label: node.label,
    nodeType: node.type,
  };
  if (node.shape !== undefined) {
    data.shape = node.shape;
  }
  if (node.colorToken !== undefined) {
    data.colorToken = node.colorToken;
  }
  if (node.size !== undefined) {
    data.size = { width: node.size.width, height: node.size.height };
  }
  const flowNode: ParleyNode = {
    id: node.id,
    type: "parley",
    position: { x: node.position.x, y: node.position.y },
    data,
  };
  // React Flow reads top-level width/height for the wrapper box. Canonical
  // size stays in data.size so measured or interaction state is never saved.
  if (node.size !== undefined) {
    flowNode.width = node.size.width;
    flowNode.height = node.size.height;
  }
  return flowNode;
}

export function setFlowEdgeLabel(
  edge: ParleyEdge,
  label: string | undefined,
): ParleyEdge {
  const updated = { ...edge };
  if (label === undefined) {
    delete updated.label;
  } else {
    updated.label = label;
  }
  updated.labelShowBg = label !== undefined && label.trim().length > 0;
  updated.labelStyle = { fill: "var(--color-text-primary)" };
  updated.labelBgStyle = { fill: "var(--color-surface-panel)" };
  updated.labelBgPadding = [4, 2];
  updated.labelBgBorderRadius = 2;
  return updated;
}

export function setFlowEdgeColor(
  edge: ParleyEdge,
  token: string | undefined,
): ParleyEdge {
  const data = { ...edge.data };
  const style = { ...edge.style };
  if (token === undefined) {
    delete data.colorToken;
  } else {
    data.colorToken = token;
  }

  const stroke = colorForToken(token);
  if (stroke === undefined) {
    delete style.stroke;
  } else {
    style.stroke = stroke;
  }
  return { ...edge, data, style };
}

function toFlowEdge(edge: DiagramEdge): ParleyEdge {
  let flowEdge: ParleyEdge = {
    id: edge.id,
    source: edge.source,
    target: edge.target,
  };
  if (edge.label !== undefined) {
    flowEdge = setFlowEdgeLabel(flowEdge, edge.label);
  }
  if (edge.colorToken !== undefined) {
    flowEdge = setFlowEdgeColor(flowEdge, edge.colorToken);
  }
  return flowEdge;
}

/** Maps a stored v1 document to controlled React Flow elements. */
export function toFlow(document: DiagramDocument): FlowDiagram {
  return {
    nodes: document.nodes.map(toFlowNode),
    edges: document.edges.map(toFlowEdge),
  };
}

function fallbackNodeType(value: DiagramNodeType): DiagramNodeType {
  return NODE_TYPES.has(value) ? value : "shape";
}

function toDiagramNode(node: ParleyNode): DiagramNode {
  const type = fallbackNodeType(node.data.nodeType);
  const diagramNode: DiagramNode = {
    id: node.id,
    type,
    position: { x: node.position.x, y: node.position.y },
    label: typeof node.data.label === "string" ? node.data.label : "",
  };
  if (type === "shape") {
    diagramNode.shape =
      node.data.shape !== undefined && SHAPE_VARIANTS.has(node.data.shape)
        ? node.data.shape
        : "rectangle";
  }
  if (typeof node.data.colorToken === "string") {
    diagramNode.colorToken = node.data.colorToken;
  }
  if (node.data.size !== undefined) {
    diagramNode.size = {
      width: node.data.size.width,
      height: node.data.size.height,
    };
  }
  return diagramNode;
}

function toDiagramEdge(edge: ParleyEdge): DiagramEdge {
  const diagramEdge: DiagramEdge = {
    id: edge.id,
    source: edge.source,
    target: edge.target,
  };
  if (typeof edge.label === "string") {
    diagramEdge.label = edge.label;
  }
  if (typeof edge.data?.colorToken === "string") {
    diagramEdge.colorToken = edge.data.colorToken;
  }
  return diagramEdge;
}

/**
 * Serializes only the v1 contract. React Flow UI state never leaves the
 * browser. Edges whose endpoints are no longer present are dropped so a node
 * deletion and its incident edges are always persisted together.
 */
export function toDocument(
  nodes: readonly ParleyNode[],
  edges: readonly ParleyEdge[],
  version: number,
): DiagramDocument {
  const nodeIds = new Set(nodes.map((node) => node.id));
  return {
    schemaVersion: 1,
    version,
    nodes: nodes.map(toDiagramNode),
    edges: edges
      .filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
      .map(toDiagramEdge),
  };
}

/** Stable, globally unique element IDs. IDs are never reused after deletion. */
export function createNodeId(): string {
  return `node-${crypto.randomUUID()}`;
}

export function createEdgeId(): string {
  return `edge-${crypto.randomUUID()}`;
}

/** Removes the chosen nodes and edges plus every edge incident to a removed node. */
export function removeElements(
  nodes: readonly ParleyNode[],
  edges: readonly ParleyEdge[],
  nodeIds: ReadonlySet<string>,
  edgeIds: ReadonlySet<string>,
): FlowDiagram {
  return {
    nodes: nodes.filter((node) => !nodeIds.has(node.id)),
    edges: edges.filter(
      (edge) =>
        !edgeIds.has(edge.id) &&
        !nodeIds.has(edge.source) &&
        !nodeIds.has(edge.target),
    ),
  };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, canonicalize(record[key])]),
    );
  }
  return value;
}

/**
 * Compares the serialized document, never React Flow-only state. Keys are
 * canonicalized so a harmless object-key reorder cannot invent a dirty or clean
 * result; element array order remains significant.
 */
export function documentsEqual(
  left: DiagramDocument,
  right: DiagramDocument,
): boolean {
  return (
    JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right))
  );
}

function isIdWithinLimit(id: string): boolean {
  return id.length > 0 && id.length <= diagramLimits.elementIdMaxLength;
}

function isLabelWithinLimit(label: string): boolean {
  return label.length <= diagramLimits.labelMaxLength;
}

function isColorTokenWithinLimit(token: string): boolean {
  return (
    token.length <= diagramLimits.colorTokenMaxLength &&
    COLOR_TOKEN_PATTERN.test(token)
  );
}

function isNodeColorWithinLimit(color: string): boolean {
  return isColorTokenWithinLimit(color) || isCanonicalHexColor(color);
}

function isCoordinateInRange(value: number): boolean {
  return (
    Number.isFinite(value) &&
    value >= -diagramLimits.coordinateLimit &&
    value <= diagramLimits.coordinateLimit
  );
}

function isNodeSizeInRange(value: unknown): value is DiagramNodeSize {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const size = value as Record<string, unknown>;
  const keys = Object.keys(size);
  return (
    keys.length === 2 &&
    keys.includes("width") &&
    keys.includes("height") &&
    typeof size.width === "number" &&
    typeof size.height === "number" &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width >= diagramLimits.nodeMinWidth &&
    size.width <= diagramLimits.nodeMaxWidth &&
    size.height >= diagramLimits.nodeMinHeight &&
    size.height <= diagramLimits.nodeMaxHeight
  );
}

/**
 * Lightweight client-side guard for the shared bounds. It prevents obvious
 * invalid saves from leaving the browser but never replaces the authoritative
 * server validation.
 */
export function documentValidationMessage(
  document: DiagramDocument,
): string | null {
  if (document.schemaVersion !== 1) {
    return "This diagram uses an unsupported document version.";
  }
  if (
    !Number.isInteger(document.version) ||
    document.version < 1 ||
    document.version > diagramLimits.maxExpectedVersion
  ) {
    return "The loaded diagram version is invalid. Reload the diagram.";
  }
  if (document.nodes.length > diagramLimits.maxNodes) {
    return `A diagram can contain at most ${diagramLimits.maxNodes} nodes.`;
  }
  if (document.edges.length > diagramLimits.maxEdges) {
    return `A diagram can contain at most ${diagramLimits.maxEdges} edges.`;
  }

  const seenIds = new Set<string>();
  const nodeIds = new Set<string>();
  for (const node of document.nodes) {
    if (!isIdWithinLimit(node.id)) {
      return `Every node needs an ID of at most ${diagramLimits.elementIdMaxLength} characters.`;
    }
    if (seenIds.has(node.id)) {
      return "Element IDs must be unique.";
    }
    seenIds.add(node.id);
    nodeIds.add(node.id);
    if (!NODE_TYPES.has(node.type)) {
      return "This diagram contains an unsupported node type.";
    }
    if (!isLabelWithinLimit(node.label)) {
      return `Node labels must be at most ${diagramLimits.labelMaxLength} characters.`;
    }
    if (
      !isCoordinateInRange(node.position.x) ||
      !isCoordinateInRange(node.position.y)
    ) {
      return `Node positions must stay between -${diagramLimits.coordinateLimit} and ${diagramLimits.coordinateLimit}.`;
    }
    if (node.size !== undefined && !isNodeSizeInRange(node.size)) {
      return `Node sizes must be between ${diagramLimits.nodeMinWidth}×${diagramLimits.nodeMinHeight} and ${diagramLimits.nodeMaxWidth}×${diagramLimits.nodeMaxHeight}.`;
    }
    if (node.type === "shape") {
      if (node.shape === undefined || !SHAPE_VARIANTS.has(node.shape)) {
        return "Shapes must be rectangles or ellipses.";
      }
    } else if (node.shape !== undefined) {
      return "Only shape nodes can have a shape variant.";
    }
    if (
      node.colorToken !== undefined &&
      !isNodeColorWithinLimit(node.colorToken)
    ) {
      return "A node color is invalid.";
    }
  }

  for (const edge of document.edges) {
    if (!isIdWithinLimit(edge.id)) {
      return `Every edge needs an ID of at most ${diagramLimits.elementIdMaxLength} characters.`;
    }
    if (seenIds.has(edge.id)) {
      return "Element IDs must be unique.";
    }
    seenIds.add(edge.id);
    if (
      !isIdWithinLimit(edge.source) ||
      !isIdWithinLimit(edge.target) ||
      !nodeIds.has(edge.source) ||
      !nodeIds.has(edge.target)
    ) {
      return "Every edge must connect two nodes in this diagram.";
    }
    if (edge.label !== undefined && !isLabelWithinLimit(edge.label)) {
      return `Edge labels must be at most ${diagramLimits.labelMaxLength} characters.`;
    }
    if (
      edge.colorToken !== undefined &&
      !isColorTokenWithinLimit(edge.colorToken)
    ) {
      return "A color token is invalid.";
    }
  }

  return null;
}
