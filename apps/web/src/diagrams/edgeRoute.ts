import {
  diagramLimits,
  type DiagramBendPoint,
  type DiagramEdgeSide,
} from "@parley/shared";

/**
 * Pure rules for manual connection bend points. Coordinates are diagram
 * coordinates, so pan and zoom never change a saved route. Routes are bounded
 * ordered lists; absent/empty routes keep the existing automatic curves.
 */

export const EDGE_BEND_LEAD_IN = 16;
const EDGE_BEND_MIN_LEAD = 8;
const COORDINATE_PRECISION = 100;

export function isBendPointInRange(value: unknown): value is DiagramBendPoint {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const point = value as Record<string, unknown>;
  const keys = Object.keys(point);
  return (
    keys.length === 2 &&
    keys.includes("x") &&
    keys.includes("y") &&
    typeof point.x === "number" &&
    typeof point.y === "number" &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    Math.abs(point.x) <= diagramLimits.coordinateLimit &&
    Math.abs(point.y) <= diagramLimits.coordinateLimit
  );
}

export function isValidBendPoints(value: unknown): value is DiagramBendPoint[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= diagramLimits.maxBendPoints &&
    value.every(isBendPointInRange)
  );
}

export function cloneBendPoints(
  points: readonly DiagramBendPoint[],
): DiagramBendPoint[] {
  return points.map((point) => ({ x: point.x, y: point.y }));
}

/** Treats an omitted route and an empty list as the same automatic curve. */
export function normalizedBendPoints(
  points: readonly DiagramBendPoint[] | undefined,
): DiagramBendPoint[] {
  return points && points.length > 0 ? cloneBendPoints(points) : [];
}

export function bendPointsEqual(
  left: readonly DiagramBendPoint[] | undefined,
  right: readonly DiagramBendPoint[] | undefined,
): boolean {
  const leftPoints = left ?? [];
  const rightPoints = right ?? [];
  if (leftPoints.length !== rightPoints.length) {
    return false;
  }
  return leftPoints.every(
    (point, index) =>
      point.x === rightPoints[index]!.x && point.y === rightPoints[index]!.y,
  );
}

/** Rounds a pointer coordinate to two decimals and keeps it inside bounds. */
export function clampRouteCoordinate(value: number): number {
  const limit = diagramLimits.coordinateLimit;
  const bounded = Math.max(-limit, Math.min(limit, value));
  const rounded =
    Math.round(bounded * COORDINATE_PRECISION) / COORDINATE_PRECISION;
  return rounded === 0 ? 0 : rounded;
}

export function routePointFromClient(point: {
  x: number;
  y: number;
}): DiagramBendPoint | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return null;
  }
  return {
    x: clampRouteCoordinate(point.x),
    y: clampRouteCoordinate(point.y),
  };
}

export function insertBendPoint(
  points: readonly DiagramBendPoint[],
  index: number,
  point: DiagramBendPoint,
): DiagramBendPoint[] | null {
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index > points.length ||
    points.length >= diagramLimits.maxBendPoints ||
    !isBendPointInRange(point)
  ) {
    return null;
  }
  const next = cloneBendPoints(points);
  next.splice(index, 0, { x: point.x, y: point.y });
  return next;
}

export function moveBendPoint(
  points: readonly DiagramBendPoint[],
  index: number,
  point: DiagramBendPoint,
): DiagramBendPoint[] | null {
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= points.length ||
    !isBendPointInRange(point)
  ) {
    return null;
  }
  const next = cloneBendPoints(points);
  next[index] = { x: point.x, y: point.y };
  return next;
}

export function removeBendPoint(
  points: readonly DiagramBendPoint[],
  index: number,
): DiagramBendPoint[] | null {
  if (!Number.isInteger(index) || index < 0 || index >= points.length) {
    return null;
  }
  return cloneBendPoints(points.filter((_, itemIndex) => itemIndex !== index));
}

export function bendPointsComparisonLabel(
  points: readonly DiagramBendPoint[] | undefined,
): string {
  if (!points || points.length === 0) {
    return "None";
  }
  const noun = points.length === 1 ? "point" : "points";
  const coordinates = points
    .map(
      (point) => `(${formatCoordinate(point.x)}, ${formatCoordinate(point.y)})`,
    )
    .join(", ");
  return `${points.length} ${noun}: ${coordinates}`;
}

function formatCoordinate(value: number): string {
  const rounded =
    Math.round(value * COORDINATE_PRECISION) / COORDINATE_PRECISION;
  return String(rounded === 0 ? 0 : rounded);
}

type RouteVertexRole =
  "source" | "sourceLead" | "bend" | "targetLead" | "target";

type RouteVertex = {
  x: number;
  y: number;
  role: RouteVertexRole;
  bendIndex?: number;
};

export type RouteInsertionAnchor = {
  /** Index in the saved bend point list where a new point belongs. */
  insertIndex: number;
  x: number;
  y: number;
  tangentX: number;
  tangentY: number;
};

export type RoutedEdgeGeometry = {
  path: string;
  labelX: number;
  labelY: number;
  vertices: RouteVertex[];
  insertionAnchors: RouteInsertionAnchor[];
};

function outwardSign(side: DiagramEdgeSide): number {
  return side === "left" ? -1 : 1;
}

function leadDistance(
  endpointX: number,
  endpointY: number,
  neighborX: number,
  neighborY: number,
  side: DiagramEdgeSide,
): number | null {
  const outward = outwardSign(side);
  const outwardDistance = outward * (neighborX - endpointX);
  if (neighborY === endpointY && outwardDistance > 0) {
    return null;
  }
  const bounded = Math.min(EDGE_BEND_LEAD_IN, Math.max(0, outwardDistance));
  return Math.max(EDGE_BEND_MIN_LEAD, bounded);
}

function appendDistinct(vertices: RouteVertex[], vertex: RouteVertex): void {
  const previous = vertices[vertices.length - 1];
  if (previous && previous.x === vertex.x && previous.y === vertex.y) {
    return;
  }
  vertices.push(vertex);
}

function buildRouteVertices({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourceSide,
  targetSide,
  bendPoints,
}: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourceSide: DiagramEdgeSide;
  targetSide: DiagramEdgeSide;
  bendPoints: readonly DiagramBendPoint[];
}): RouteVertex[] {
  const vertices: RouteVertex[] = [{ x: sourceX, y: sourceY, role: "source" }];
  if (bendPoints.length > 0) {
    const first = bendPoints[0]!;
    const sourceLead = leadDistance(
      sourceX,
      sourceY,
      first.x,
      first.y,
      sourceSide,
    );
    if (sourceLead !== null) {
      appendDistinct(vertices, {
        x: sourceX + outwardSign(sourceSide) * sourceLead,
        y: sourceY,
        role: "sourceLead",
      });
    }
    bendPoints.forEach((point, bendIndex) => {
      appendDistinct(vertices, {
        x: point.x,
        y: point.y,
        role: "bend",
        bendIndex,
      });
    });
    const last = bendPoints[bendPoints.length - 1]!;
    const targetLead = leadDistance(
      targetX,
      targetY,
      last.x,
      last.y,
      targetSide,
    );
    if (targetLead !== null) {
      appendDistinct(vertices, {
        x: targetX + outwardSign(targetSide) * targetLead,
        y: targetY,
        role: "targetLead",
      });
    }
  }
  appendDistinct(vertices, { x: targetX, y: targetY, role: "target" });
  return vertices;
}

function segmentLength(
  from: { x: number; y: number },
  to: { x: number; y: number },
): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

function polylineTotalLength(vertices: readonly RouteVertex[]): number {
  let total = 0;
  for (let index = 1; index < vertices.length; index += 1) {
    total += segmentLength(vertices[index - 1]!, vertices[index]!);
  }
  return total;
}

function pointAlongPolyline(
  vertices: readonly RouteVertex[],
  distance: number,
): { x: number; y: number; tangentX: number; tangentY: number } {
  if (vertices.length === 0) {
    return { x: 0, y: 0, tangentX: 1, tangentY: 0 };
  }
  if (vertices.length === 1) {
    return {
      x: vertices[0]!.x,
      y: vertices[0]!.y,
      tangentX: 1,
      tangentY: 0,
    };
  }
  let remaining = Math.max(0, distance);
  for (let index = 1; index < vertices.length; index += 1) {
    const from = vertices[index - 1]!;
    const to = vertices[index]!;
    const length = segmentLength(from, to);
    if (length === 0) {
      continue;
    }
    if (remaining <= length || index === vertices.length - 1) {
      const ratio = Math.min(1, Math.max(0, remaining / length));
      return {
        x: from.x + (to.x - from.x) * ratio,
        y: from.y + (to.y - from.y) * ratio,
        tangentX: (to.x - from.x) / length,
        tangentY: (to.y - from.y) / length,
      };
    }
    remaining -= length;
  }
  const last = vertices[vertices.length - 1]!;
  return { x: last.x, y: last.y, tangentX: 1, tangentY: 0 };
}

function insertionAnchorsFor(
  vertices: readonly RouteVertex[],
  bendCount: number,
): RouteInsertionAnchor[] {
  const sourceIndex = 0;
  const targetIndex = vertices.length - 1;
  const bendVertexIndexes = vertices
    .map((vertex, index) => (vertex.role === "bend" ? index : -1))
    .filter((index) => index >= 0);
  const anchors: RouteInsertionAnchor[] = [];
  for (let insertIndex = 0; insertIndex <= bendCount; insertIndex += 1) {
    const startIndex =
      insertIndex === 0 ? sourceIndex : bendVertexIndexes[insertIndex - 1]!;
    const endIndex =
      insertIndex === bendCount ? targetIndex : bendVertexIndexes[insertIndex]!;
    const portion = vertices.slice(startIndex, endIndex + 1);
    const total = polylineTotalLength(portion);
    const midpoint = pointAlongPolyline(portion, total / 2);
    anchors.push({
      insertIndex,
      x: midpoint.x,
      y: midpoint.y,
      tangentX: midpoint.tangentX,
      tangentY: midpoint.tangentY,
    });
  }
  return anchors;
}

export function routedEdgePath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourceSide,
  targetSide,
  bendPoints,
}: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourceSide: DiagramEdgeSide;
  targetSide: DiagramEdgeSide;
  bendPoints: readonly DiagramBendPoint[];
}): RoutedEdgeGeometry {
  const vertices = buildRouteVertices({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourceSide,
    targetSide,
    bendPoints,
  });
  const path = vertices
    .map(
      (vertex, index) =>
        `${index === 0 ? "M" : "L"} ${formatCoordinate(vertex.x)},${formatCoordinate(vertex.y)}`,
    )
    .join(" ");
  const total = polylineTotalLength(vertices);
  const label = pointAlongPolyline(vertices, total / 2);
  return {
    path,
    labelX: label.x,
    labelY: label.y,
    vertices,
    insertionAnchors: insertionAnchorsFor(vertices, bendPoints.length),
  };
}

/**
 * Moves an insertion control control away from a label when the path midpoint
 * would place the two controls on top of each other. The path itself never
 * changes; only the HTML control position shifts.
 */
export function offsetControlFromLabel(
  anchor: { x: number; y: number; tangentX: number; tangentY: number },
  labelPoint: { x: number; y: number } | null,
  hasLabel: boolean,
): { x: number; y: number } {
  if (!hasLabel || labelPoint === null) {
    return { x: anchor.x, y: anchor.y };
  }
  const clearance = 28;
  const distance = Math.hypot(anchor.x - labelPoint.x, anchor.y - labelPoint.y);
  if (distance >= clearance) {
    return { x: anchor.x, y: anchor.y };
  }
  const length = Math.hypot(anchor.tangentX, anchor.tangentY) || 1;
  let normalX = -anchor.tangentY / length;
  let normalY = anchor.tangentX / length;
  if (normalY < 0 || (normalY === 0 && normalX < 0)) {
    normalX = -normalX;
    normalY = -normalY;
  }
  const offset = 24;
  const first = {
    x: anchor.x + normalX * offset,
    y: anchor.y + normalY * offset,
  };
  const second = {
    x: anchor.x - normalX * offset,
    y: anchor.y - normalY * offset,
  };
  const firstDistance = Math.hypot(
    first.x - labelPoint.x,
    first.y - labelPoint.y,
  );
  const secondDistance = Math.hypot(
    second.x - labelPoint.x,
    second.y - labelPoint.y,
  );
  return firstDistance >= secondDistance ? first : second;
}

/**
 * One local drag session. A drag previews points locally and commits one
 * route edit on release; cancellation or a conflicting remote route discards
 * the preview without touching the confirmed route.
 */
export type BendDragSession = {
  edgeId: string;
  index: number;
  base: DiagramBendPoint[];
  points: DiagramBendPoint[];
};

export function beginBendDrag(
  edgeId: string,
  index: number,
  stored: readonly DiagramBendPoint[] | undefined,
): BendDragSession | null {
  if (!stored || !isValidBendPoints(stored)) {
    return null;
  }
  if (!Number.isInteger(index) || index < 0 || index >= stored.length) {
    return null;
  }
  return {
    edgeId,
    index,
    base: cloneBendPoints(stored),
    points: cloneBendPoints(stored),
  };
}

export function previewBendDrag(
  session: BendDragSession,
  point: DiagramBendPoint | null,
): BendDragSession {
  if (point === null) {
    return session;
  }
  const moved = moveBendPoint(session.points, session.index, point);
  if (moved === null) {
    return session;
  }
  return { ...session, points: moved };
}

export type BendDragOutcome =
  | { outcome: "commit"; points: DiagramBendPoint[] }
  | {
      outcome: "discard";
      reason: "deleted" | "conflict" | "invalid" | "unchanged";
    };

export function completeBendDrag(
  session: BendDragSession,
  releasePoint: DiagramBendPoint | null,
  latestStored: readonly DiagramBendPoint[] | undefined,
  edgeExists: boolean,
): BendDragOutcome {
  if (!edgeExists) {
    return { outcome: "discard", reason: "deleted" };
  }
  if (
    !latestStored ||
    !isValidBendPoints(latestStored) ||
    !bendPointsEqual(session.base, latestStored)
  ) {
    return { outcome: "discard", reason: "conflict" };
  }
  const finalSession = previewBendDrag(session, releasePoint);
  if (!isValidBendPoints(finalSession.points)) {
    return { outcome: "discard", reason: "invalid" };
  }
  if (bendPointsEqual(session.base, finalSession.points)) {
    return { outcome: "discard", reason: "unchanged" };
  }
  return { outcome: "commit", points: cloneBendPoints(finalSession.points) };
}

/** True when a remote stored route no longer matches the drag starting route. */
export function bendDragConflicts(
  session: BendDragSession,
  latestStored: readonly DiagramBendPoint[] | undefined,
): boolean {
  return (
    !latestStored ||
    !isValidBendPoints(latestStored) ||
    !bendPointsEqual(session.base, latestStored)
  );
}
