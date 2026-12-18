import type {
  DiagramDocument,
  DiagramEdge,
  DiagramNode,
  DiagramOperation,
} from "@parley/shared";
import { documentValidationMessage } from "../diagrams/document.ts";
import { cloneBendPoints } from "../diagrams/edgeRoute.ts";

/**
 * Pure confirmed-state reducer for the S5A operation contract. The client
 * applies only authoritative broadcast operations with the next contiguous
 * version. Any operation that cannot apply cleanly returns null so the caller
 * exposes a resync-required state instead of corrupting the graph.
 */

function cloneNode(node: DiagramNode): DiagramNode {
  return {
    ...node,
    position: { x: node.position.x, y: node.position.y },
    ...(node.size === undefined
      ? {}
      : { size: { width: node.size.width, height: node.size.height } }),
  };
}

function cloneEdge(edge: DiagramEdge): DiagramEdge {
  return {
    ...edge,
    ...(edge.bendPoints === undefined
      ? {}
      : { bendPoints: cloneBendPoints(edge.bendPoints) }),
  };
}

export function applyConfirmedOperation(
  document: DiagramDocument,
  operation: DiagramOperation,
): DiagramDocument | null {
  const nodes = document.nodes.map(cloneNode);
  const edges = document.edges.map(cloneEdge);
  const { kind, payload } = operation;

  switch (kind) {
    case "node.create": {
      const node = payload.node;
      if (
        nodes.some(({ id }) => id === node.id) ||
        edges.some(({ id }) => id === node.id)
      ) {
        return null;
      }
      nodes.push(cloneNode(node));
      break;
    }
    case "edge.create": {
      const edge = payload.edge;
      if (
        nodes.some(({ id }) => id === edge.id) ||
        edges.some(({ id }) => id === edge.id)
      ) {
        return null;
      }
      if (
        !nodes.some(({ id }) => id === edge.source) ||
        !nodes.some(({ id }) => id === edge.target)
      ) {
        return null;
      }
      edges.push(cloneEdge(edge));
      break;
    }
    case "node.move":
    case "node.patch":
    case "node.delete": {
      const index = nodes.findIndex(({ id }) => id === payload.id);
      const node = nodes[index];
      if (!node) {
        return null;
      }
      if (kind === "node.delete") {
        const nextNodes = nodes.filter(({ id }) => id !== payload.id);
        const nextEdges = edges.filter(
          ({ source, target }) =>
            source !== payload.id && target !== payload.id,
        );
        nodes.length = 0;
        nodes.push(...nextNodes);
        edges.length = 0;
        edges.push(...nextEdges);
        break;
      }
      if (kind === "node.move") {
        nodes[index] = {
          ...node,
          position: {
            x: payload.position.x,
            y: payload.position.y,
          },
        };
      } else {
        const { colorToken, position, size, cornerRounding, fill, ...changes } =
          payload.changes;
        if (changes.shape !== undefined && node.type !== "shape") {
          return null;
        }
        if (
          (cornerRounding !== undefined || fill !== undefined) &&
          node.type !== "shape"
        ) {
          return null;
        }
        const updated = cloneNode(node);
        if (changes.label !== undefined) {
          updated.label = changes.label;
        }
        if (changes.shape !== undefined) {
          updated.shape = changes.shape;
          if (changes.shape === "ellipse") {
            delete updated.cornerRounding;
          }
        }
        if (position !== undefined) {
          updated.position = { x: position.x, y: position.y };
        }
        if (size !== undefined) {
          updated.size = { width: size.width, height: size.height };
        }
        if (colorToken === null) {
          delete updated.colorToken;
        } else if (colorToken !== undefined) {
          updated.colorToken = colorToken;
        }
        if (fill === null) delete updated.fill;
        else if (fill !== undefined) updated.fill = fill;
        if (cornerRounding === null) {
          delete updated.cornerRounding;
        } else if (cornerRounding !== undefined) {
          const shape = changes.shape ?? node.shape;
          if (shape === undefined || shape === "ellipse") {
            return null;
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
      if (!edge) {
        return null;
      }
      if (kind === "edge.delete") {
        edges.splice(index, 1);
      } else {
        const updated = cloneEdge(edge);
        const { label, colorToken, startArrowhead, endArrowhead, bendPoints } =
          payload.changes;
        if (label === null) {
          delete updated.label;
        } else if (label !== undefined) {
          updated.label = label;
        }
        if (colorToken === null) {
          delete updated.colorToken;
        } else if (colorToken !== undefined) {
          updated.colorToken = colorToken;
        }
        if (startArrowhead === null) {
          delete updated.startArrowhead;
        } else if (startArrowhead !== undefined) {
          updated.startArrowhead = startArrowhead;
        }
        if (endArrowhead === null) {
          delete updated.endArrowhead;
        } else if (endArrowhead !== undefined) {
          updated.endArrowhead = endArrowhead;
        }
        if (bendPoints === null) {
          delete updated.bendPoints;
        } else if (bendPoints !== undefined) {
          updated.bendPoints = cloneBendPoints(bendPoints);
        }
        edges[index] = updated;
      }
      break;
    }
  }

  const next: DiagramDocument = {
    schemaVersion: 1,
    version: document.version,
    nodes,
    edges,
  };
  if (documentValidationMessage(next) !== null) {
    return null;
  }
  return next;
}
