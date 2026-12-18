import { createElement, type ComponentType } from "react";
import {
  Braces,
  Component,
  Cpu,
  Database,
  Diamond,
  Laptop,
  ListOrdered,
  Network,
  Router,
  Server,
  Shield,
  Split,
  Square,
  Circle,
  Type,
} from "lucide-react";
import { diagramLimits, type DiagramNode } from "@parley/shared";
import type { XYPosition } from "@xyflow/react";
import { toFlowNode, type ParleyNode } from "./document.ts";

type StencilIcon = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

const ParallelogramIcon: StencilIcon = ({ className, "aria-hidden": hidden }) =>
  createElement(
    "svg",
    {
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 2,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className,
      "aria-hidden": hidden,
      focusable: "false",
    },
    createElement("polygon", { points: "7 5 22 5 17 19 2 19" }),
  );

export type Stencil = {
  name: string;
  defaultLabel: string;
  icon: StencilIcon;
} & (
  | { type: "shape"; shape: NonNullable<DiagramNode["shape"]> }
  | { type: Exclude<DiagramNode["type"], "shape">; shape?: never }
);

export const stencils = {
  router: {
    name: "Router",
    type: "router",
    defaultLabel: "Router",
    icon: Router,
  },
  switch: {
    name: "Switch",
    type: "switch",
    defaultLabel: "Switch",
    icon: Network,
  },
  firewall: {
    name: "Firewall",
    type: "firewall",
    defaultLabel: "Firewall",
    icon: Shield,
  },
  client: {
    name: "Client",
    type: "client",
    defaultLabel: "Client",
    icon: Laptop,
  },
  "load-balancer": {
    name: "Load balancer",
    type: "load-balancer",
    defaultLabel: "Load balancer",
    icon: Split,
  },
  server: {
    name: "Server",
    type: "server",
    defaultLabel: "Server",
    icon: Server,
  },
  database: {
    name: "Database",
    type: "database",
    defaultLabel: "Database",
    icon: Database,
  },
  "api-service": {
    name: "API service",
    type: "api-service",
    defaultLabel: "API service",
    icon: Braces,
  },
  queue: {
    name: "Queue",
    type: "queue",
    defaultLabel: "Queue",
    icon: ListOrdered,
  },
  worker: {
    name: "Worker",
    type: "worker",
    defaultLabel: "Worker",
    icon: Cpu,
  },
  component: {
    name: "Component",
    type: "component",
    defaultLabel: "Component",
    icon: Component,
  },
  rectangle: {
    name: "Rectangle",
    type: "shape",
    shape: "rectangle",
    defaultLabel: "",
    icon: Square,
  },
  ellipse: {
    name: "Ellipse",
    type: "shape",
    shape: "ellipse",
    defaultLabel: "",
    icon: Circle,
  },
  diamond: {
    name: "Diamond",
    type: "shape",
    shape: "diamond",
    defaultLabel: "",
    icon: Diamond,
  },
  parallelogram: {
    name: "Parallelogram",
    type: "shape",
    shape: "parallelogram",
    defaultLabel: "",
    icon: ParallelogramIcon,
  },
  text: { name: "Text", type: "text", defaultLabel: "Text", icon: Type },
} satisfies Record<
  Exclude<DiagramNode["type"], "shape"> | NonNullable<DiagramNode["shape"]>,
  Stencil
>;

export const stencilNodeWidth = diagramLimits.nodeDefaultWidth;
export const stencilNodeMinHeight = diagramLimits.nodeDefaultHeight;

export function stencilPlacement(
  pane: { left: number; top: number; width: number; height: number },
  zoom: number,
  nodeCount: number,
  screenToFlowPosition: (point: XYPosition) => XYPosition,
): XYPosition | null {
  if (pane.width <= 0 || pane.height <= 0) {
    return null;
  }

  const horizontalRoom = Math.max(
    0,
    (pane.width - stencilNodeWidth * zoom) / 2,
  );
  const verticalRoom = Math.max(
    0,
    (pane.height - stencilNodeMinHeight * zoom) / 2,
  );
  const cascadeSlots = 9;
  const slot = nodeCount % cascadeSlots;
  const cascadeStep = (room: number) =>
    Math.min(14, room / (2 * (cascadeSlots - 1)));
  const position = screenToFlowPosition({
    x: pane.left + horizontalRoom + slot * cascadeStep(horizontalRoom),
    y: pane.top + verticalRoom + slot * cascadeStep(verticalRoom),
  });
  return [position.x, position.y].every(
    (value) =>
      Number.isFinite(value) &&
      Math.abs(value) <= diagramLimits.coordinateLimit,
  )
    ? position
    : null;
}

export function stencilLimitReached(nodeCount: number): boolean {
  return nodeCount >= diagramLimits.maxNodes;
}

export function createStencilNode(
  stencil: Stencil,
  position: XYPosition,
  id: string,
): DiagramNode {
  return {
    id,
    type: stencil.type,
    label: stencil.defaultLabel,
    position: { x: position.x, y: position.y },
    ...(stencil.shape === undefined ? {} : { shape: stencil.shape }),
  };
}

export function appendStencil(
  nodes: ParleyNode[],
  stencil: Stencil,
  position: XYPosition,
  id: string,
): ParleyNode[] {
  if (stencilLimitReached(nodes.length)) {
    return nodes;
  }
  return [...nodes, toFlowNode(createStencilNode(stencil, position, id))];
}
