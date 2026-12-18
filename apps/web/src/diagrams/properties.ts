import {
  diagramLimits,
  isShapeFill,
  type DiagramBendPoint,
  type DiagramShapeFill,
  type DiagramEdgeArrowhead,
  type DiagramShapeVariant,
} from "@parley/shared";
import { isCanonicalHexColor } from "./borderColor.ts";
import { isEdgeArrowhead } from "./edgeArrowheads.ts";
import { isValidBendPoints } from "./edgeRoute.ts";
import {
  isShapeVariant,
  isValidCornerRounding,
  supportsCornerRounding,
} from "./shapeGeometry.ts";
import {
  setFlowEdgeArrowhead,
  setFlowEdgeBendPoints,
  setFlowEdgeColor,
  setFlowEdgeLabel,
  type FlowDiagram,
  type ParleyEdge,
  type ParleyNode,
} from "./document.ts";

export const propertyColors = {
  "": "Default",
  accent: "Blue",
  success: "Green",
  warning: "Amber",
  danger: "Red",
  "text-secondary": "Slate",
} as const;

type Selection =
  | { kind: "node"; element: ParleyNode }
  | { kind: "edge"; element: ParleyEdge }
  | { kind: "none" }
  | { kind: "multiple" };

export function diagramSelection({ nodes, edges }: FlowDiagram): Selection {
  const selectedNodes = nodes.filter((node) => node.selected);
  const selectedEdges = edges.filter((edge) => edge.selected);
  const count = selectedNodes.length + selectedEdges.length;
  if (count !== 1) {
    return { kind: count === 0 ? "none" : "multiple" };
  }
  const [node] = selectedNodes;
  const [edge] = selectedEdges;
  if (node) {
    return { kind: "node", element: node };
  }
  return edge ? { kind: "edge", element: edge } : { kind: "none" };
}

export type PropertyTarget = { kind: "node" | "edge"; id: string };
export type PropertyEdit =
  | { field: "label" | "color"; value: string }
  | { field: "fill"; value: DiagramShapeFill | null }
  | { field: "shape"; value: DiagramShapeVariant }
  | { field: "cornerRounding"; value: number }
  | {
      field: "startArrowhead" | "endArrowhead";
      value: DiagramEdgeArrowhead;
    }
  | { field: "bendPoints"; value: DiagramBendPoint[] | null };

/** Node borders accept the existing presets plus canonical custom #RRGGBB. */
export function isNodeBorderColorValue(value: string): boolean {
  return Object.hasOwn(propertyColors, value) || isCanonicalHexColor(value);
}

export function editDiagramProperty(
  draft: FlowDiagram,
  target: PropertyTarget,
  edit: PropertyEdit,
): FlowDiagram {
  const selection = diagramSelection(draft);
  if (selection.kind !== target.kind || selection.element.id !== target.id) {
    return draft;
  }
  if (
    edit.field === "label" &&
    edit.value.length > diagramLimits.labelMaxLength
  ) {
    return draft;
  }
  if (edit.field === "cornerRounding" && !isValidCornerRounding(edit.value)) {
    return draft;
  }
  if (
    (edit.field === "startArrowhead" || edit.field === "endArrowhead") &&
    !isEdgeArrowhead(edit.value)
  ) {
    return draft;
  }
  if (
    edit.field === "bendPoints" &&
    edit.value !== null &&
    !isValidBendPoints(edit.value)
  ) {
    return draft;
  }
  if (edit.field === "color") {
    const validColor =
      selection.kind === "node"
        ? isNodeBorderColorValue(edit.value)
        : Object.hasOwn(propertyColors, edit.value);
    if (!validColor) {
      return draft;
    }
  }

  if (selection.kind === "node") {
    const node = selection.element;
    const data = { ...node.data };
    switch (edit.field) {
      case "label":
        data.label = edit.value;
        break;
      case "shape":
        if (data.nodeType !== "shape" || !isShapeVariant(edit.value)) {
          return draft;
        }
        data.shape = edit.value;
        if (edit.value === "ellipse") {
          delete data.cornerRounding;
        }
        break;
      case "cornerRounding":
        if (
          data.nodeType !== "shape" ||
          !supportsCornerRounding(data.shape ?? "rectangle")
        ) {
          return draft;
        }
        if (!isValidCornerRounding(edit.value)) {
          return draft;
        }
        data.cornerRounding = edit.value;
        break;
      case "fill":
        if (
          data.nodeType !== "shape" ||
          (edit.value !== null && !isShapeFill(edit.value))
        ) {
          return draft;
        }
        if (edit.value === null) delete data.fill;
        else data.fill = edit.value;
        return {
          ...draft,
          nodes: draft.nodes.map((item) =>
            item.id === node.id
              ? {
                  ...node,
                  data,
                  style: {
                    ...node.style,
                    pointerEvents: edit.value === "none" ? "none" : undefined,
                  },
                }
              : item,
          ),
        };
      case "color":
        if (data.nodeType === "text") {
          return draft;
        }
        if (edit.value === "") {
          delete data.colorToken;
        } else {
          data.colorToken = edit.value;
        }
        break;
      case "startArrowhead":
      case "endArrowhead":
      case "bendPoints":
        return draft;
    }
    return {
      ...draft,
      nodes: draft.nodes.map((item) =>
        item.id === node.id ? { ...node, data } : item,
      ),
    };
  }

  if (
    edit.field === "shape" ||
    edit.field === "cornerRounding" ||
    edit.field === "fill"
  ) {
    return draft;
  }
  const edge = selection.element;
  let updated: ParleyEdge;
  if (edit.field === "label") {
    updated = setFlowEdgeLabel(
      edge,
      edit.value === "" ? undefined : edit.value,
    );
  } else if (edit.field === "color") {
    updated = setFlowEdgeColor(
      edge,
      edit.value === "" ? undefined : edit.value,
    );
  } else if (edit.field === "bendPoints") {
    updated = setFlowEdgeBendPoints(edge, edit.value);
  } else {
    if (!isEdgeArrowhead(edit.value)) {
      return draft;
    }
    updated = setFlowEdgeArrowhead(
      edge,
      edit.field === "startArrowhead" ? "start" : "end",
      edit.value,
    );
  }
  return {
    ...draft,
    edges: draft.edges.map((item) => (item.id === edge.id ? updated : item)),
  };
}

export function keepDeletionInInspector(event: {
  key: string;
  stopPropagation: () => void;
}): void {
  if (event.key === "Backspace" || event.key === "Delete") {
    event.stopPropagation();
  }
}
