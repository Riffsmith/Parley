import type {
  DiagramBendPoint,
  DiagramDocument,
  DiagramEdge,
  DiagramEdgeSide,
  DiagramNode,
  DiagramNodeType,
  DiagramOperation,
  DiagramShapeFill,
} from "@parley/shared";
import type {
  ValidationFailure,
  ValidationSuccess,
} from "../auth/validation.ts";
import { InvalidDiagramMutationError } from "./errors.ts";

// Mirrors diagramLimits in @parley/shared.
export const DIAGRAM_NAME_MAX_LENGTH = 120;

// Save-document limits mirror diagramLimits in @parley/shared (kept local
// because the API runs TypeScript sources directly through Node and does not
// execute workspace TypeScript at runtime).
export const DIAGRAM_MAX_NODES = 500;
export const DIAGRAM_MAX_EDGES = 1000;
export const DIAGRAM_ELEMENT_ID_MAX_LENGTH = 128;
export const DIAGRAM_LABEL_MAX_LENGTH = 200;
export const DIAGRAM_COLOR_TOKEN_MAX_LENGTH = 32;
export const DIAGRAM_COORDINATE_LIMIT = 1_000_000;
export const DIAGRAM_NODE_DEFAULT_WIDTH = 160;
export const DIAGRAM_NODE_DEFAULT_HEIGHT = 56;
export const DIAGRAM_NODE_MIN_WIDTH = 96;
export const DIAGRAM_NODE_MIN_HEIGHT = 44;
export const DIAGRAM_NODE_MAX_WIDTH = 2_000;
export const DIAGRAM_NODE_MAX_HEIGHT = 2_000;
export const DIAGRAM_CORNER_ROUNDING_MIN = 0;
export const DIAGRAM_CORNER_ROUNDING_MAX = 100;
export const DIAGRAM_MAX_BEND_POINTS = 32;
export const DIAGRAM_MAX_EXPECTED_VERSION = 2_147_483_646;

// Diagram document v1 vocabulary. Mirrors DiagramNodeType and
// DiagramShapeVariant in @parley/shared.
const NODE_TYPES: readonly string[] = [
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
  "queue",
  "worker",
];
const SHAPE_VARIANTS: readonly string[] = [
  "rectangle",
  "ellipse",
  "diamond",
  "parallelogram",
];
const EDGE_ARROWHEADS: readonly string[] = ["none", "arrow"];
// Bounded presentation token: lowercase word with optional dashes.
const COLOR_TOKEN_PATTERN = /^[a-z][a-z0-9-]*$/;
// Custom node border colors are stored only in canonical uppercase #RRGGBB.
const NODE_COLOR_HEX_PATTERN = /^#[0-9A-F]{6}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidCornerRounding(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= DIAGRAM_CORNER_ROUNDING_MIN &&
    value <= DIAGRAM_CORNER_ROUNDING_MAX
  );
}

function isDiagramEdgeSide(value: unknown): value is DiagramEdgeSide {
  return value === "left" || value === "right";
}

function isValidEdgeArrowhead(value: unknown): value is "none" | "arrow" {
  return typeof value === "string" && EDGE_ARROWHEADS.includes(value);
}

export function validateDiagramNameInput(
  body: unknown,
): ValidationSuccess<{ name: string }> | ValidationFailure {
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }
  if (typeof body.name !== "string" || body.name.trim().length === 0) {
    return { ok: false, fieldErrors: { name: "Enter a diagram name." } };
  }
  const name = body.name.trim();
  if (name.length > DIAGRAM_NAME_MAX_LENGTH) {
    return {
      ok: false,
      fieldErrors: {
        name: `Diagram name must be at most ${DIAGRAM_NAME_MAX_LENGTH} characters.`,
      },
    };
  }
  return { ok: true, value: { name } };
}

function reportUnknownKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
  path: string,
  fieldErrors: Record<string, string>,
): void {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) {
      fieldErrors[`${path}.${key}`] = "This field is not supported.";
    }
  }
}

/** Validates an element id (node or edge): non-empty string within the limit. */
function validateElementId(
  value: unknown,
  path: string,
  fieldErrors: Record<string, string>,
): boolean {
  if (typeof value !== "string" || value.length === 0) {
    fieldErrors[path] = "Enter an element id.";
    return false;
  }
  if (value.length > DIAGRAM_ELEMENT_ID_MAX_LENGTH) {
    fieldErrors[path] =
      `Element ids must be at most ${DIAGRAM_ELEMENT_ID_MAX_LENGTH} characters.`;
    return false;
  }
  return true;
}

function validateColorToken(
  value: unknown,
  path: string,
  fieldErrors: Record<string, string>,
): boolean {
  if (typeof value !== "string") {
    fieldErrors[path] = "Color must be a token string.";
    return false;
  }
  if (
    value.length > DIAGRAM_COLOR_TOKEN_MAX_LENGTH ||
    !COLOR_TOKEN_PATTERN.test(value)
  ) {
    fieldErrors[path] =
      `Color tokens must start with a lowercase letter and use only lowercase letters, digits and dashes, at most ${DIAGRAM_COLOR_TOKEN_MAX_LENGTH} characters.`;
    return false;
  }
  return true;
}

function validateNodeColor(
  value: unknown,
  path: string,
  fieldErrors: Record<string, string>,
): boolean {
  if (typeof value === "string" && NODE_COLOR_HEX_PATTERN.test(value)) {
    return true;
  }
  if (typeof value === "string" && value.startsWith("#")) {
    fieldErrors[path] = "Custom node colors must use canonical #RRGGBB.";
    return false;
  }
  return validateColorToken(value, path, fieldErrors);
}

function validatePosition(
  value: unknown,
  path: string,
  fieldErrors: Record<string, string>,
): boolean {
  if (!isRecord(value)) {
    fieldErrors[path] = "Position must contain x and y.";
    return false;
  }
  reportUnknownKeys(value, ["x", "y"], path, fieldErrors);
  let ok = true;
  for (const axis of ["x", "y"] as const) {
    const coordinate = value[axis];
    if (
      typeof coordinate !== "number" ||
      !Number.isFinite(coordinate) ||
      coordinate < -DIAGRAM_COORDINATE_LIMIT ||
      coordinate > DIAGRAM_COORDINATE_LIMIT
    ) {
      fieldErrors[`${path}.${axis}`] =
        `Coordinates must be finite numbers between -${DIAGRAM_COORDINATE_LIMIT} and ${DIAGRAM_COORDINATE_LIMIT}.`;
      ok = false;
    }
  }
  return ok;
}

/** Validates and clones one bounded ordered bend-point list. */
function validateBendPoints(
  value: unknown,
  path: string,
  fieldErrors: Record<string, string>,
): DiagramBendPoint[] | null {
  if (!Array.isArray(value)) {
    fieldErrors[path] = "Bend points must be an array.";
    return null;
  }
  if (value.length === 0) {
    fieldErrors[path] = "Bend points must contain at least one point.";
    return null;
  }
  if (value.length > DIAGRAM_MAX_BEND_POINTS) {
    fieldErrors[path] =
      `Bend points can contain at most ${DIAGRAM_MAX_BEND_POINTS} points.`;
    return null;
  }
  let ok = true;
  const points: DiagramBendPoint[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    const pointPath = `${path}[${index}]`;
    const errorCount = Object.keys(fieldErrors).length;
    const validCoordinates = validatePosition(entry, pointPath, fieldErrors);
    if (!validCoordinates || Object.keys(fieldErrors).length > errorCount) {
      ok = false;
      continue;
    }
    const point = entry as Record<string, unknown>;
    points.push({ x: (point.x as number) + 0, y: (point.y as number) + 0 });
  }
  return ok ? points : null;
}

function validateNodeSize(
  value: unknown,
  path: string,
  fieldErrors: Record<string, string>,
): boolean {
  if (!isRecord(value)) {
    fieldErrors[path] = "Size must contain width and height.";
    return false;
  }
  reportUnknownKeys(value, ["width", "height"], path, fieldErrors);
  let ok = true;
  const bounds = {
    width: [DIAGRAM_NODE_MIN_WIDTH, DIAGRAM_NODE_MAX_WIDTH] as const,
    height: [DIAGRAM_NODE_MIN_HEIGHT, DIAGRAM_NODE_MAX_HEIGHT] as const,
  };
  for (const axis of ["width", "height"] as const) {
    const measurement = value[axis];
    const [min, max] = bounds[axis];
    if (
      typeof measurement !== "number" ||
      !Number.isFinite(measurement) ||
      measurement < min ||
      measurement > max
    ) {
      fieldErrors[`${path}.${axis}`] =
        `Node ${axis} must be a finite number between ${min} and ${max}.`;
      ok = false;
    }
  }
  return ok;
}

function validateLabel(
  value: unknown,
  required: boolean,
  path: string,
  fieldErrors: Record<string, string>,
): boolean {
  if (value === undefined) {
    if (required) {
      fieldErrors[path] = "Enter a label.";
      return false;
    }
    return true;
  }
  if (typeof value !== "string" || value.length > DIAGRAM_LABEL_MAX_LENGTH) {
    fieldErrors[path] =
      `Labels must be strings of at most ${DIAGRAM_LABEL_MAX_LENGTH} characters.`;
    return false;
  }
  return true;
}

// Mirrors the browser-safe shared fill vocabulary, checked by a drift test.
function isShapeFill(value: unknown): value is DiagramShapeFill {
  return (
    typeof value === "string" &&
    ([
      "none",
      "accent",
      "success",
      "warning",
      "danger",
      "text-secondary",
    ].includes(value) ||
      (value.length === 7 && /^#[0-9A-F]{6}$/.test(value)))
  );
}

/** Validates one node entry and rebuilds it canonically (no extra keys). */
function validateNodeEntry(
  entry: unknown,
  path: string,
  fieldErrors: Record<string, string>,
): DiagramNode | null {
  if (!isRecord(entry)) {
    fieldErrors[path] = "Each node must be an object.";
    return null;
  }
  // shape is allowed only for type "shape"; every other key outside the
  // contract (UI state such as selected, data, width) is rejected.
  const allowedKeys = ["id", "type", "position", "label", "colorToken", "size"];
  if (entry.type === "shape") {
    allowedKeys.push("shape", "cornerRounding", "fill");
  }
  reportUnknownKeys(entry, allowedKeys, path, fieldErrors);

  let ok = validateElementId(entry.id, `${path}.id`, fieldErrors);
  if (typeof entry.type !== "string" || !NODE_TYPES.includes(entry.type)) {
    fieldErrors[`${path}.type`] = "Choose a supported node type.";
    ok = false;
  }
  if (!validatePosition(entry.position, `${path}.position`, fieldErrors)) {
    ok = false;
  }
  // Node labels are required and may be empty.
  if (!validateLabel(entry.label, true, `${path}.label`, fieldErrors)) {
    ok = false;
  }
  if (entry.type === "shape") {
    if (
      typeof entry.shape !== "string" ||
      !SHAPE_VARIANTS.includes(entry.shape)
    ) {
      fieldErrors[`${path}.shape`] =
        "Shapes must be rectangle, ellipse, diamond or parallelogram.";
      ok = false;
    } else if (entry.cornerRounding !== undefined) {
      if (entry.shape === "ellipse") {
        fieldErrors[`${path}.cornerRounding`] =
          "Ellipse nodes cannot have corner rounding.";
        ok = false;
      } else if (!isValidCornerRounding(entry.cornerRounding)) {
        fieldErrors[`${path}.cornerRounding`] =
          `Corner rounding must be a whole number between ${DIAGRAM_CORNER_ROUNDING_MIN} and ${DIAGRAM_CORNER_ROUNDING_MAX}.`;
        ok = false;
      }
    }
  }
  if (entry.fill !== undefined && !isShapeFill(entry.fill)) {
    fieldErrors[`${path}.fill`] =
      "Choose None, a preset, or an opaque HEX color.";
    ok = false;
  }
  if (entry.colorToken !== undefined) {
    if (
      !validateNodeColor(entry.colorToken, `${path}.colorToken`, fieldErrors)
    ) {
      ok = false;
    }
  }
  if (entry.size !== undefined) {
    if (!validateNodeSize(entry.size, `${path}.size`, fieldErrors)) {
      ok = false;
    }
  }
  if (!ok) {
    return null;
  }

  const node: DiagramNode = {
    id: entry.id as string,
    type: entry.type as DiagramNodeType,
    position: {
      x: ((entry.position as Record<string, unknown>).x as number) + 0,
      y: ((entry.position as Record<string, unknown>).y as number) + 0,
    },
    label: entry.label as string,
  };
  // shape exists only when it passed the type "shape" check above; a shape key
  // on any other type was already rejected as unsupported.
  if (entry.type === "shape") {
    node.shape = entry.shape as NonNullable<DiagramNode["shape"]>;
    if (isShapeFill(entry.fill)) node.fill = entry.fill;
    if (entry.shape !== "ellipse" && entry.cornerRounding !== undefined) {
      node.cornerRounding = entry.cornerRounding as number;
    }
  }
  if (entry.colorToken !== undefined) {
    node.colorToken = entry.colorToken as string;
  }
  if (entry.size !== undefined) {
    const size = entry.size as Record<string, unknown>;
    node.size = {
      width: (size.width as number) + 0,
      height: (size.height as number) + 0,
    };
  }
  return node;
}

/** Validates one edge entry against the node id set of the same document. */
function validateEdgeEntry(
  entry: unknown,
  path: string,
  nodeIds: ReadonlySet<string>,
  fieldErrors: Record<string, string>,
): DiagramEdge | null {
  if (!isRecord(entry)) {
    fieldErrors[path] = "Each edge must be an object.";
    return null;
  }
  reportUnknownKeys(
    entry,
    [
      "id",
      "source",
      "target",
      "sourceSide",
      "targetSide",
      "label",
      "colorToken",
      "startArrowhead",
      "endArrowhead",
      "bendPoints",
    ],
    path,
    fieldErrors,
  );

  let ok = validateElementId(entry.id, `${path}.id`, fieldErrors);
  for (const endpoint of ["source", "target"] as const) {
    const value = entry[endpoint];
    const endpointPath = `${path}.${endpoint}`;
    if (
      typeof value !== "string" ||
      value.length === 0 ||
      value.length > DIAGRAM_ELEMENT_ID_MAX_LENGTH
    ) {
      fieldErrors[endpointPath] = "Edges must connect two node ids.";
      ok = false;
      continue;
    }
    // Self-referencing edges are legal; dangling references are not.
    if (!nodeIds.has(value)) {
      fieldErrors[endpointPath] = "Edges must connect nodes in this diagram.";
      ok = false;
    }
  }
  // Edge labels are optional.
  if (!validateLabel(entry.label, false, `${path}.label`, fieldErrors)) {
    ok = false;
  }
  if (entry.colorToken !== undefined) {
    if (
      !validateColorToken(entry.colorToken, `${path}.colorToken`, fieldErrors)
    ) {
      ok = false;
    }
  }
  for (const arrowhead of ["startArrowhead", "endArrowhead"] as const) {
    if (
      entry[arrowhead] !== undefined &&
      !isValidEdgeArrowhead(entry[arrowhead])
    ) {
      fieldErrors[`${path}.${arrowhead}`] =
        "Edge arrowheads must be none or arrow.";
      ok = false;
    }
  }
  for (const side of ["sourceSide", "targetSide"] as const) {
    if (entry[side] !== undefined && !isDiagramEdgeSide(entry[side])) {
      fieldErrors[`${path}.${side}`] =
        "Connection sides must be left or right.";
      ok = false;
    }
  }
  let bendPoints: DiagramBendPoint[] | null = null;
  if (entry.bendPoints !== undefined) {
    bendPoints = validateBendPoints(
      entry.bendPoints,
      `${path}.bendPoints`,
      fieldErrors,
    );
    if (!bendPoints) {
      ok = false;
    }
  }
  if (!ok) {
    return null;
  }

  const edge: DiagramEdge = {
    id: entry.id as string,
    source: entry.source as string,
    target: entry.target as string,
  };
  for (const side of ["sourceSide", "targetSide"] as const) {
    if (isDiagramEdgeSide(entry[side])) {
      edge[side] = entry[side];
    }
  }
  if (entry.label !== undefined) {
    edge.label = entry.label as string;
  }
  if (entry.colorToken !== undefined) {
    edge.colorToken = entry.colorToken as string;
  }
  if (entry.startArrowhead !== undefined) {
    edge.startArrowhead = entry.startArrowhead as "none" | "arrow";
  }
  if (entry.endArrowhead !== undefined) {
    edge.endArrowhead = entry.endArrowhead as "none" | "arrow";
  }
  if (bendPoints !== null) {
    edge.bendPoints = bendPoints;
  }
  return edge;
}

/**
 * Validates one node/edge id list for global uniqueness across both kinds.
 * Duplicate ids are reported at the duplicate's own path; nothing is dropped.
 */
function collectUniqueIds(
  entries: readonly { id: string }[],
  pathFor: (index: number) => string,
  seen: Set<string>,
  fieldErrors: Record<string, string>,
): void {
  entries.forEach((entry, index) => {
    if (seen.has(entry.id)) {
      fieldErrors[pathFor(index)] = "Element ids must be unique.";
    } else {
      seen.add(entry.id);
    }
  });
}

function validateNodes(
  value: unknown,
  fieldErrors: Record<string, string>,
): DiagramNode[] | null {
  if (!Array.isArray(value)) {
    fieldErrors["document.nodes"] = "Nodes must be an array.";
    return null;
  }
  if (value.length > DIAGRAM_MAX_NODES) {
    fieldErrors["document.nodes"] =
      `A diagram may contain at most ${DIAGRAM_MAX_NODES} nodes.`;
    return null;
  }
  const nodes: DiagramNode[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const node = validateNodeEntry(
      value[index],
      `document.nodes[${index}]`,
      fieldErrors,
    );
    if (!node) {
      return null;
    }
    nodes.push(node);
  }
  return nodes;
}

function validateEdges(
  value: unknown,
  nodeIds: ReadonlySet<string>,
  fieldErrors: Record<string, string>,
): DiagramEdge[] | null {
  if (!Array.isArray(value)) {
    fieldErrors["document.edges"] = "Edges must be an array.";
    return null;
  }
  if (value.length > DIAGRAM_MAX_EDGES) {
    fieldErrors["document.edges"] =
      `A diagram may contain at most ${DIAGRAM_MAX_EDGES} edges.`;
    return null;
  }
  const edges: DiagramEdge[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const edge = validateEdgeEntry(
      value[index],
      `document.edges[${index}]`,
      nodeIds,
      fieldErrors,
    );
    if (!edge) {
      return null;
    }
    edges.push(edge);
  }
  return edges;
}

/**
 * Validates a raw diagram document value (the body's `document` field) and
 * rebuilds it canonically: exactly the contract keys, in the shared shapes.
 * Nothing is trimmed, deduplicated or repaired; any deviation is a field
 * error. Returns null after recording at least one field error.
 */
function validateDiagramDocument(
  value: Record<string, unknown>,
  fieldErrors: Record<string, string>,
): DiagramDocument | null {
  reportUnknownKeys(
    value,
    ["schemaVersion", "version", "nodes", "edges"],
    "document",
    fieldErrors,
  );

  if (value.schemaVersion !== 1) {
    fieldErrors["document.schemaVersion"] = "Schema version must be 1.";
  }
  // version is the last committed version the client loaded: the optimistic
  // concurrency token. It must be a valid committed version number, never a
  // free-form next version.
  if (
    typeof value.version !== "number" ||
    !Number.isInteger(value.version) ||
    value.version < 1 ||
    value.version > DIAGRAM_MAX_EXPECTED_VERSION
  ) {
    fieldErrors["document.version"] =
      `Version must be a whole number between 1 and ${DIAGRAM_MAX_EXPECTED_VERSION}.`;
  }

  const nodes = validateNodes(value.nodes, fieldErrors);
  if (!nodes) {
    return null;
  }
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = validateEdges(value.edges, nodeIds, fieldErrors);
  if (!edges) {
    return null;
  }

  // Ids are unique across nodes and edges together.
  const seenIds = new Set<string>();
  collectUniqueIds(
    nodes,
    (index) => `document.nodes[${index}].id`,
    seenIds,
    fieldErrors,
  );
  collectUniqueIds(
    edges,
    (index) => `document.edges[${index}].id`,
    seenIds,
    fieldErrors,
  );

  if (Object.keys(fieldErrors).length > 0) {
    return null;
  }
  return {
    schemaVersion: 1,
    version: value.version as number,
    nodes,
    edges,
  };
}

/**
 * Validates a full-document save request body ({ document: DiagramDocument }
 * and nothing else). The document's embedded version is the expected version
 * the server compares against the stored row; it is never trusted as the next
 * version. Reusable by later socket/operation mutation paths.
 */
export function validateSaveDiagramInput(
  body: unknown,
): ValidationSuccess<DiagramDocument> | ValidationFailure {
  // Null-prototype error map: a JSON body can carry an own enumerable
  // "__proto__" key (JSON.parse produces one). Writing such a key onto a
  // plain {} would hit the Object.prototype setter instead of recording an
  // own error, silently accepting the unsupported key. With a null
  // prototype every assignment is a plain own-property write, so each
  // unknown key always produces a recorded field error.
  const fieldErrors: Record<string, string> = Object.create(null);
  if (!isRecord(body)) {
    return {
      ok: false,
      fieldErrors: { form: "Request body must be a JSON object." },
    };
  }
  // The only supported body key is document; anything else (for example a
  // root-level workspaceId or client metadata) is rejected.
  for (const key of Object.keys(body)) {
    if (key !== "document") {
      fieldErrors[key] = "This field is not supported.";
    }
  }
  if (!isRecord(body.document)) {
    fieldErrors.document ??= "Submit a diagram document.";
  }
  let document: DiagramDocument | null = null;
  if (isRecord(body.document)) {
    document = validateDiagramDocument(body.document, fieldErrors);
  }
  if (!document || Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  return { ok: true, value: document };
}

function hasOnlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

export function parseDiagramOperation(input: unknown): DiagramOperation {
  if (
    !isRecord(input) ||
    !hasOnlyKeys(input, ["opId", "kind", "payload"]) ||
    typeof input.opId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(input.opId) ||
    !isRecord(input.payload)
  ) {
    throw new InvalidDiagramMutationError();
  }

  const { opId, kind, payload } = input;
  const errors: Record<string, string> = Object.create(null);
  if (kind === "node.create" && hasOnlyKeys(payload, ["node"])) {
    const node = validateNodeEntry(payload.node, "node", errors);
    if (node && Object.keys(errors).length === 0) {
      return { opId, kind, payload: { node } };
    }
  } else if (
    kind === "edge.create" &&
    hasOnlyKeys(payload, ["edge"]) &&
    isRecord(payload.edge)
  ) {
    const { source, target } = payload.edge;
    if (typeof source === "string" && typeof target === "string") {
      // Validate endpoint syntax here. Membership is checked on the locked graph.
      const edge = validateEdgeEntry(
        payload.edge,
        "edge",
        new Set([source, target]),
        errors,
      );
      if (edge && Object.keys(errors).length === 0) {
        return { opId, kind, payload: { edge } };
      }
    }
  } else if (
    typeof payload.id === "string" &&
    validateElementId(payload.id, "id", errors)
  ) {
    const { id } = payload;
    if (
      (kind === "node.delete" || kind === "edge.delete") &&
      hasOnlyKeys(payload, ["id"])
    ) {
      return { opId, kind, payload: { id } };
    }
    if (
      kind === "node.move" &&
      hasOnlyKeys(payload, ["id", "position"]) &&
      isRecord(payload.position) &&
      validatePosition(payload.position, "position", errors) &&
      Object.keys(errors).length === 0
    ) {
      return {
        opId,
        kind,
        payload: {
          id,
          position: {
            x: (payload.position.x as number) + 0,
            y: (payload.position.y as number) + 0,
          },
        },
      };
    }
    if (
      (kind === "node.patch" || kind === "edge.patch") &&
      hasOnlyKeys(payload, ["id", "changes"]) &&
      isRecord(payload.changes)
    ) {
      const { changes } = payload;
      const keys =
        kind === "node.patch"
          ? [
              "label",
              "shape",
              "colorToken",
              "position",
              "size",
              "cornerRounding",
              "fill",
            ]
          : [
              "label",
              "colorToken",
              "startArrowhead",
              "endArrowhead",
              "bendPoints",
            ];
      if (Object.keys(changes).length > 0 && hasOnlyKeys(changes, keys)) {
        const {
          label,
          colorToken,
          shape,
          position,
          size,
          cornerRounding,
          startArrowhead,
          endArrowhead,
          bendPoints,
        } = changes;
        const patch: {
          label?: string;
          colorToken?: string | null;
          shape?: NonNullable<DiagramNode["shape"]>;
          position?: DiagramNode["position"];
          size?: NonNullable<DiagramNode["size"]>;
          cornerRounding?: number | null;
          fill?: DiagramShapeFill | null;
          startArrowhead?: "none" | "arrow" | null;
          endArrowhead?: "none" | "arrow" | null;
          bendPoints?: DiagramBendPoint[] | null;
        } = {};
        if (kind === "node.patch" && Object.hasOwn(changes, "fill")) {
          const { fill } = changes;
          if (fill !== null && !isShapeFill(fill)) {
            throw new InvalidDiagramMutationError();
          }
          patch.fill = fill;
        }
        if (Object.hasOwn(changes, "colorToken")) {
          if (
            colorToken !== null &&
            !(kind === "node.patch"
              ? validateNodeColor(colorToken, "colorToken", errors)
              : validateColorToken(colorToken, "colorToken", errors))
          ) {
            throw new InvalidDiagramMutationError();
          }
          patch.colorToken = colorToken as string | null;
        }
        if (Object.hasOwn(changes, "shape")) {
          if (typeof shape !== "string" || !SHAPE_VARIANTS.includes(shape)) {
            throw new InvalidDiagramMutationError();
          }
          patch.shape = shape as NonNullable<DiagramNode["shape"]>;
        }
        if (kind === "node.patch" && Object.hasOwn(changes, "cornerRounding")) {
          if (
            cornerRounding !== null &&
            !isValidCornerRounding(cornerRounding)
          ) {
            throw new InvalidDiagramMutationError();
          }
          patch.cornerRounding = cornerRounding as number | null;
        }
        if (kind === "edge.patch" && Object.hasOwn(changes, "startArrowhead")) {
          if (
            startArrowhead !== null &&
            !isValidEdgeArrowhead(startArrowhead)
          ) {
            throw new InvalidDiagramMutationError();
          }
          patch.startArrowhead = startArrowhead as "none" | "arrow" | null;
        }
        if (kind === "edge.patch" && Object.hasOwn(changes, "endArrowhead")) {
          if (endArrowhead !== null && !isValidEdgeArrowhead(endArrowhead)) {
            throw new InvalidDiagramMutationError();
          }
          patch.endArrowhead = endArrowhead as "none" | "arrow" | null;
        }
        if (kind === "edge.patch" && Object.hasOwn(changes, "bendPoints")) {
          if (bendPoints === null) {
            patch.bendPoints = null;
          } else {
            const validated = validateBendPoints(
              bendPoints,
              "bendPoints",
              errors,
            );
            if (!validated) {
              throw new InvalidDiagramMutationError();
            }
            patch.bendPoints = validated;
          }
        }
        if (kind === "node.patch" && Object.hasOwn(changes, "position")) {
          if (
            !isRecord(position) ||
            !validatePosition(position, "position", errors) ||
            Object.keys(errors).length > 0
          ) {
            throw new InvalidDiagramMutationError();
          }
          patch.position = {
            x: (position.x as number) + 0,
            y: (position.y as number) + 0,
          };
        }
        if (kind === "node.patch" && Object.hasOwn(changes, "size")) {
          if (
            !isRecord(size) ||
            !validateNodeSize(size, "size", errors) ||
            Object.keys(errors).length > 0
          ) {
            throw new InvalidDiagramMutationError();
          }
          patch.size = {
            width: (size.width as number) + 0,
            height: (size.height as number) + 0,
          };
        }
        let edgeLabelNull = false;
        if (Object.hasOwn(changes, "label")) {
          if (kind === "edge.patch" && label === null) {
            edgeLabelNull = true;
          } else {
            if (
              typeof label !== "string" ||
              !validateLabel(label, true, "label", errors)
            ) {
              throw new InvalidDiagramMutationError();
            }
            patch.label = label;
          }
        }
        if (kind === "node.patch") {
          return { opId, kind, payload: { id, changes: patch } };
        }
        const edgeChanges: {
          label?: string | null;
          colorToken?: string | null;
          startArrowhead?: "none" | "arrow" | null;
          endArrowhead?: "none" | "arrow" | null;
          bendPoints?: DiagramBendPoint[] | null;
        } = {};
        if (patch.colorToken !== undefined) {
          edgeChanges.colorToken = patch.colorToken;
        }
        if (edgeLabelNull) {
          edgeChanges.label = null;
        } else if (patch.label !== undefined) {
          edgeChanges.label = patch.label;
        }
        if (patch.startArrowhead !== undefined) {
          edgeChanges.startArrowhead = patch.startArrowhead;
        }
        if (patch.endArrowhead !== undefined) {
          edgeChanges.endArrowhead = patch.endArrowhead;
        }
        if (patch.bendPoints !== undefined) {
          edgeChanges.bendPoints = patch.bendPoints;
        }
        return {
          opId,
          kind: "edge.patch",
          payload: { id, changes: edgeChanges },
        };
      }
    }
  }
  throw new InvalidDiagramMutationError();
}
