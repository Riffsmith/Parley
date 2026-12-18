import { diagramLimits, type DiagramShapeVariant } from "@parley/shared";

/**
 * Pure outline geometry for the editable shape variants. Rectangle, Diamond
 * and Parallelogram draw their visible outline as an SVG path so corner
 * rounding curves the real stroke instead of a wrapper box. Ellipse keeps its
 * existing CSS ellipse and never carries a corner rounding value.
 */

export type RoundedShapeVariant = Exclude<DiagramShapeVariant, "ellipse">;

export type ShapeSize = {
  width: number;
  height: number;
};

export type ShapePoint = {
  x: number;
  y: number;
};

export const shapeVariants: readonly DiagramShapeVariant[] = [
  "rectangle",
  "ellipse",
  "diamond",
  "parallelogram",
];

export const shapeVariantNames: Readonly<Record<DiagramShapeVariant, string>> =
  {
    rectangle: "Rectangle",
    ellipse: "Ellipse",
    diamond: "Diamond",
    parallelogram: "Parallelogram",
  };

export function isShapeVariant(value: unknown): value is DiagramShapeVariant {
  return (
    typeof value === "string" &&
    (shapeVariants as readonly string[]).includes(value)
  );
}

export function supportsCornerRounding(
  shape: DiagramShapeVariant | undefined,
): shape is RoundedShapeVariant {
  return (
    shape === "rectangle" || shape === "diamond" || shape === "parallelogram"
  );
}

export function isValidCornerRounding(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= diagramLimits.cornerRoundingMin &&
    value <= diagramLimits.cornerRoundingMax
  );
}

/** Unsupported or invalid stored values render as the legacy sharp outline. */
export function cornerRoundingForNode(
  shape: DiagramShapeVariant | undefined,
  value: unknown,
): number {
  return supportsCornerRounding(shape) && isValidCornerRounding(value)
    ? value
    : 0;
}

function positiveSize(size: ShapeSize): ShapeSize {
  return {
    width: Number.isFinite(size.width) && size.width > 0 ? size.width : 1,
    height: Number.isFinite(size.height) && size.height > 0 ? size.height : 1,
  };
}

/**
 * Slant of the parallelogram. Bounded by both width and height so the top and
 * bottom edges and the slanted sides stay positive at every allowed node size.
 */
export function parallelogramInset(size: ShapeSize): number {
  const { width, height } = positiveSize(size);
  return Math.min(width * 0.24, height * 0.5);
}

function polygonVertices(
  shape: RoundedShapeVariant,
  size: ShapeSize,
): ShapePoint[] {
  const { width: w, height: h } = positiveSize(size);
  if (shape === "diamond") {
    return [
      { x: w / 2, y: 0 },
      { x: w, y: h / 2 },
      { x: w / 2, y: h },
      { x: 0, y: h / 2 },
    ];
  }
  if (shape === "parallelogram") {
    const inset = parallelogramInset({ width: w, height: h });
    return [
      { x: inset, y: 0 },
      { x: w, y: 0 },
      { x: w - inset, y: h },
      { x: 0, y: h },
    ];
  }
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
}

function formatNumber(value: number): string {
  return String(Number(value.toFixed(3)));
}

function distance(a: ShapePoint, b: ShapePoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function unitVector(from: ShapePoint, to: ShapePoint): ShapePoint {
  const length = distance(from, to);
  if (length === 0) {
    return { x: 0, y: 0 };
  }
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

function sharpPath(vertices: readonly ShapePoint[]): string {
  return `${vertices
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${formatNumber(point.x)} ${formatNumber(point.y)}`,
    )
    .join(" ")} Z`;
}

function roundedPath(vertices: readonly ShapePoint[], radius: number): string {
  const count = vertices.length;
  const segments: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const previous = vertices[(index - 1 + count) % count]!;
    const current = vertices[index]!;
    const next = vertices[(index + 1) % count]!;
    const incoming = unitVector(previous, current);
    const outgoing = unitVector(current, next);
    const start = {
      x: current.x - incoming.x * radius,
      y: current.y - incoming.y * radius,
    };
    const end = {
      x: current.x + outgoing.x * radius,
      y: current.y + outgoing.y * radius,
    };
    if (index === 0) {
      segments.push(`M${formatNumber(start.x)} ${formatNumber(start.y)}`);
    } else {
      segments.push(`L${formatNumber(start.x)} ${formatNumber(start.y)}`);
    }
    segments.push(
      `Q${formatNumber(current.x)} ${formatNumber(current.y)} ${formatNumber(end.x)} ${formatNumber(end.y)}`,
    );
  }
  segments.push("Z");
  return segments.join(" ");
}

function normalizedRounding(rounding: number): number {
  return (
    (Number.isFinite(rounding)
      ? Math.min(
          diagramLimits.cornerRoundingMax,
          Math.max(diagramLimits.cornerRoundingMin, rounding),
        )
      : 0) / diagramLimits.cornerRoundingMax
  );
}

/**
 * Builds the closed SVG path for one rounded shape. The requested 0-100 scale
 * maps to the largest common corner radius the polygon allows (half of its
 * shortest edge), so 0 is sharp and 100 stays geometrically valid at small or
 * narrow sizes.
 */
export function shapeOutlinePath(
  shape: RoundedShapeVariant,
  size: ShapeSize,
  rounding: number,
): string {
  const vertices = polygonVertices(shape, size);
  const clamped = normalizedRounding(rounding);
  if (clamped <= 0) {
    return sharpPath(vertices);
  }
  const edgeLengths = vertices.map((point, index) =>
    distance(point, vertices[(index + 1) % vertices.length]!),
  );
  const maxRadius = Math.min(...edgeLengths) / 2;
  const radius = clamped * maxRadius;
  return radius > 0 ? roundedPath(vertices, radius) : sharpPath(vertices);
}

/**
 * Side anchors on the outline as fractions of the node box. The midpoint of
 * a rounded Diamond's quadratic is inset by up to one eighth of its width.
 */
export function shapeHandlePositions(
  shape: RoundedShapeVariant,
  size: ShapeSize,
  rounding = 0,
): { left: ShapePoint; right: ShapePoint } {
  const fraction =
    shape === "parallelogram"
      ? parallelogramInset(size) / (2 * positiveSize(size).width)
      : shape === "diamond"
        ? normalizedRounding(rounding) / 8
        : 0;
  return {
    left: { x: fraction, y: 0.5 },
    right: { x: 1 - fraction, y: 0.5 },
  };
}
