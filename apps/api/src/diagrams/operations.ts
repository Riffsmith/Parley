import type { DiagramDocument, DiagramOperation } from "@parley/shared";
import {
  DiagramOperationConflictError,
  InvalidDiagramMutationError,
} from "./errors.ts";

export function applyOperation(
  document: DiagramDocument,
  operation: DiagramOperation,
): DiagramDocument {
  const nodes = [...document.nodes];
  const edges = [...document.edges];
  const { kind, payload } = operation;

  switch (kind) {
    case "node.create":
    case "edge.create": {
      const element = kind === "node.create" ? payload.node : payload.edge;
      if (
        nodes.some(({ id }) => id === element.id) ||
        edges.some(({ id }) => id === element.id)
      ) {
        throw new DiagramOperationConflictError("occupied-id");
      }
      if (kind === "node.create") {
        nodes.push(payload.node);
      } else {
        const { source, target } = payload.edge;
        if (
          !nodes.some(({ id }) => id === source) ||
          !nodes.some(({ id }) => id === target)
        ) {
          throw new DiagramOperationConflictError("missing-endpoint");
        }
        edges.push(payload.edge);
      }
      break;
    }
    case "node.move":
    case "node.patch":
    case "node.delete": {
      const index = nodes.findIndex(({ id }) => id === payload.id);
      const node = nodes[index];
      if (!node) throw new DiagramOperationConflictError("missing-target");
      if (kind === "node.delete") {
        return {
          ...document,
          nodes: nodes.filter(({ id }) => id !== payload.id),
          edges: edges.filter(
            ({ source, target }) =>
              source !== payload.id && target !== payload.id,
          ),
        };
      }
      if (kind === "node.move") {
        nodes[index] = { ...node, position: payload.position };
      } else {
        const { colorToken, position, size, cornerRounding, fill, ...changes } =
          payload.changes;
        if (changes.shape !== undefined && node.type !== "shape") {
          throw new InvalidDiagramMutationError();
        }
        if (
          (cornerRounding !== undefined || fill !== undefined) &&
          node.type !== "shape"
        ) {
          throw new InvalidDiagramMutationError();
        }
        const updated = { ...node, ...changes };
        if (position !== undefined) {
          updated.position = { x: position.x, y: position.y };
        }
        if (size !== undefined) {
          updated.size = { width: size.width, height: size.height };
        }
        if (colorToken === null) delete updated.colorToken;
        else if (colorToken !== undefined) updated.colorToken = colorToken;
        if (fill === null) delete updated.fill;
        else if (fill !== undefined) updated.fill = fill;
        if (changes.shape === "ellipse") {
          delete updated.cornerRounding;
        }
        if (cornerRounding === null) {
          delete updated.cornerRounding;
        } else if (cornerRounding !== undefined) {
          const shape = changes.shape ?? node.shape;
          if (shape === undefined || shape === "ellipse") {
            throw new InvalidDiagramMutationError();
          }
          updated.cornerRounding = cornerRounding;
        }
        nodes[index] = updated;
      }
      break;
    }
    case "edge.patch":
    case "edge.delete": {
      const index = edges.findIndex(({ id }) => id === payload.id);
      const edge = edges[index];
      if (!edge) throw new DiagramOperationConflictError("missing-target");
      if (kind === "edge.delete") {
        edges.splice(index, 1);
      } else {
        const { label, colorToken, startArrowhead, endArrowhead, bendPoints } =
          payload.changes;
        const updated = { ...edge };
        if (label === null) delete updated.label;
        else if (label !== undefined) updated.label = label;
        if (colorToken === null) delete updated.colorToken;
        else if (colorToken !== undefined) updated.colorToken = colorToken;
        if (startArrowhead === null) delete updated.startArrowhead;
        else if (startArrowhead !== undefined) {
          updated.startArrowhead = startArrowhead;
        }
        if (endArrowhead === null) delete updated.endArrowhead;
        else if (endArrowhead !== undefined) {
          updated.endArrowhead = endArrowhead;
        }
        if (bendPoints === null) delete updated.bendPoints;
        else if (bendPoints !== undefined) {
          updated.bendPoints = bendPoints.map((point) => ({
            x: point.x,
            y: point.y,
          }));
        }
        edges[index] = updated;
      }
      break;
    }
  }
  return { ...document, nodes, edges };
}
