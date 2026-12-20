import {
  authLimits,
  isDiagramEdgeSide,
  isShapeFill,
  diagramLimits,
  type DiagramBendPoint,
  type Participant,
  type DiagramDocument,
  type DiagramEdge,
  type DiagramNode,
  type DiagramNodeSize,
  type DiagramNodeType,
  type DiagramOperation,
  type DiagramShapeVariant,
  type RealtimeErrorCode,
  type RealtimeServerMessage,
} from "@parley/shared";
import { isCanonicalHexColor } from "../diagrams/borderColor.ts";
import { documentValidationMessage } from "../diagrams/document.ts";
import { isEdgeArrowhead } from "../diagrams/edgeArrowheads.ts";
import { cloneBendPoints, isValidBendPoints } from "../diagrams/edgeRoute.ts";
import {
  isShapeVariant,
  isValidCornerRounding,
} from "../diagrams/shapeGeometry.ts";

/**
 * Browser-side boundary validation for the S5B realtime wire contract. Every
 * incoming frame is narrowed from unknown; malformed envelopes and operations
 * are rejected instead of reaching the confirmed graph.
 */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const COLOR_TOKEN_PATTERN = /^[a-z][a-z0-9-]*$/;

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
  "queue",
  "worker",
]);

const SHAPE_VARIANTS: ReadonlySet<string> = new Set([
  "rectangle",
  "ellipse",
  "diamond",
  "parallelogram",
]);

const ERROR_CODES: ReadonlySet<string> = new Set([
  "INVALID_MESSAGE",
  "INVALID_OPERATION",
  "NOT_JOINED",
  "NOT_FOUND",
  "CONFLICT",
  "DELETED",
  "ACCESS_REVOKED",
  "UNAUTHENTICATED",
  "INTERNAL_ERROR",
]);

export type ParsedServerFrame =
  | { ok: true; message: RealtimeServerMessage }
  | { ok: false; reason: string; ephemeral?: true };

export function isValidOperationId(value: unknown): value is string {
  return typeof value === "string" && OPERATION_ID_PATTERN.test(value);
}

/** Generates a fresh client operation ID that satisfies the wire contract. */
export function createOperationId(): string {
  return `op-${crypto.randomUUID()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowedKeys.includes(key));
}

function isVersion(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= diagramLimits.maxExpectedVersion
  );
}

function isElementId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= diagramLimits.elementIdMaxLength
  );
}

function isLabel(value: unknown): value is string {
  return (
    typeof value === "string" && value.length <= diagramLimits.labelMaxLength
  );
}

function isColorToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= diagramLimits.colorTokenMaxLength &&
    COLOR_TOKEN_PATTERN.test(value)
  );
}

function isNodeColorToken(value: unknown): value is string {
  return (
    isColorToken(value) ||
    (typeof value === "string" && isCanonicalHexColor(value))
  );
}

function isCoordinate(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= -diagramLimits.coordinateLimit &&
    value <= diagramLimits.coordinateLimit
  );
}

function parsePosition(value: unknown): DiagramNode["position"] | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ["x", "y"])) {
    return null;
  }
  if (!isCoordinate(value.x) || !isCoordinate(value.y)) {
    return null;
  }
  return { x: value.x, y: value.y };
}

function parseNodeSize(value: unknown): DiagramNodeSize | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ["width", "height"])) {
    return null;
  }
  if (
    typeof value.width !== "number" ||
    typeof value.height !== "number" ||
    !Number.isFinite(value.width) ||
    !Number.isFinite(value.height) ||
    value.width < diagramLimits.nodeMinWidth ||
    value.width > diagramLimits.nodeMaxWidth ||
    value.height < diagramLimits.nodeMinHeight ||
    value.height > diagramLimits.nodeMaxHeight
  ) {
    return null;
  }
  return { width: value.width, height: value.height };
}

function parseNode(value: unknown): DiagramNode | null {
  if (!isRecord(value)) {
    return null;
  }
  const allowedKeys = ["id", "type", "position", "label", "colorToken", "size"];
  if (value.type === "shape") {
    allowedKeys.push("shape", "cornerRounding", "fill");
  }
  if (!hasOnlyKeys(value, allowedKeys)) {
    return null;
  }
  if (
    !isElementId(value.id) ||
    typeof value.type !== "string" ||
    !NODE_TYPES.has(value.type) ||
    !isLabel(value.label)
  ) {
    return null;
  }
  const position = parsePosition(value.position);
  if (!position) {
    return null;
  }
  const node: DiagramNode = {
    id: value.id,
    type: value.type as DiagramNodeType,
    position,
    label: value.label,
  };
  if (value.type === "shape") {
    if (typeof value.shape !== "string" || !SHAPE_VARIANTS.has(value.shape)) {
      return null;
    }
    node.shape = value.shape as DiagramShapeVariant;
    if (value.cornerRounding !== undefined) {
      if (
        !isShapeVariant(value.shape) ||
        value.shape === "ellipse" ||
        !isValidCornerRounding(value.cornerRounding)
      ) {
        return null;
      }
      node.cornerRounding = value.cornerRounding;
    }
  }
  if (value.fill !== undefined) {
    if (!isShapeFill(value.fill)) return null;
    node.fill = value.fill;
  }
  if (value.colorToken !== undefined) {
    if (!isNodeColorToken(value.colorToken)) {
      return null;
    }
    node.colorToken = value.colorToken;
  }
  if (value.size !== undefined) {
    const size = parseNodeSize(value.size);
    if (!size) {
      return null;
    }
    node.size = size;
  }
  return node;
}

function parseEdge(value: unknown): DiagramEdge | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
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
    ])
  ) {
    return null;
  }
  if (
    !isElementId(value.id) ||
    !isElementId(value.source) ||
    !isElementId(value.target)
  ) {
    return null;
  }
  const edge: DiagramEdge = {
    id: value.id,
    source: value.source,
    target: value.target,
  };
  if (value.bendPoints !== undefined) {
    if (!isValidBendPoints(value.bendPoints)) {
      return null;
    }
    edge.bendPoints = cloneBendPoints(value.bendPoints);
  }
  if (value.label !== undefined) {
    if (!isLabel(value.label)) {
      return null;
    }
    edge.label = value.label;
  }
  if (value.colorToken !== undefined) {
    if (!isColorToken(value.colorToken)) {
      return null;
    }
    edge.colorToken = value.colorToken;
  }
  if (value.startArrowhead !== undefined) {
    if (!isEdgeArrowhead(value.startArrowhead)) {
      return null;
    }
    edge.startArrowhead = value.startArrowhead;
  }
  if (value.endArrowhead !== undefined) {
    if (!isEdgeArrowhead(value.endArrowhead)) {
      return null;
    }
    edge.endArrowhead = value.endArrowhead;
  }
  for (const side of ["sourceSide", "targetSide"] as const) {
    const selectedSide = value[side];
    if (selectedSide === undefined) continue;
    if (!isDiagramEdgeSide(selectedSide)) {
      return null;
    }
    edge[side] = selectedSide;
  }
  return edge;
}

function parseDocument(value: unknown): DiagramDocument | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["schemaVersion", "version", "nodes", "edges"]) ||
    value.schemaVersion !== 1 ||
    !isVersion(value.version) ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges)
  ) {
    return null;
  }
  const nodes: DiagramNode[] = [];
  for (const entry of value.nodes) {
    const node = parseNode(entry);
    if (!node) {
      return null;
    }
    nodes.push(node);
  }
  const edges: DiagramEdge[] = [];
  for (const entry of value.edges) {
    const edge = parseEdge(entry);
    if (!edge) {
      return null;
    }
    edges.push(edge);
  }
  const document: DiagramDocument = {
    schemaVersion: 1,
    version: value.version,
    nodes,
    edges,
  };
  if (documentValidationMessage(document) !== null) {
    return null;
  }
  return document;
}

function parseNodePatchChanges(value: Record<string, unknown>): {
  label?: string;
  shape?: DiagramShapeVariant;
  colorToken?: string | null;
  position?: DiagramNode["position"];
  size?: DiagramNodeSize;
  cornerRounding?: number | null;
  fill?: NonNullable<DiagramNode["fill"]> | null;
} | null {
  if (
    !hasOnlyKeys(value, [
      "label",
      "shape",
      "colorToken",
      "position",
      "size",
      "cornerRounding",
      "fill",
    ])
  ) {
    return null;
  }
  const keys = Object.keys(value);
  if (keys.length === 0) {
    return null;
  }
  const changes: {
    label?: string;
    shape?: DiagramShapeVariant;
    colorToken?: string | null;
    position?: DiagramNode["position"];
    size?: DiagramNodeSize;
    cornerRounding?: number | null;
    fill?: NonNullable<DiagramNode["fill"]> | null;
  } = {};
  if (Object.hasOwn(value, "label")) {
    if (!isLabel(value.label)) {
      return null;
    }
    changes.label = value.label;
  }
  if (Object.hasOwn(value, "shape")) {
    if (typeof value.shape !== "string" || !SHAPE_VARIANTS.has(value.shape)) {
      return null;
    }
    changes.shape = value.shape as DiagramShapeVariant;
  }
  if (Object.hasOwn(value, "colorToken")) {
    if (value.colorToken !== null && !isNodeColorToken(value.colorToken)) {
      return null;
    }
    changes.colorToken = value.colorToken as string | null;
  }
  if (Object.hasOwn(value, "position")) {
    const position = parsePosition(value.position);
    if (!position) {
      return null;
    }
    changes.position = position;
  }
  if (Object.hasOwn(value, "size")) {
    const size = parseNodeSize(value.size);
    if (!size) {
      return null;
    }
    changes.size = size;
  }
  if (Object.hasOwn(value, "cornerRounding")) {
    if (
      value.cornerRounding !== null &&
      !isValidCornerRounding(value.cornerRounding)
    ) {
      return null;
    }
    changes.cornerRounding = value.cornerRounding as number | null;
  }
  if (Object.hasOwn(value, "fill")) {
    if (value.fill !== null && !isShapeFill(value.fill)) return null;
    changes.fill = value.fill;
  }
  return changes;
}

function parseEdgePatchChanges(value: Record<string, unknown>): {
  label?: string | null;
  colorToken?: string | null;
  startArrowhead?: NonNullable<DiagramEdge["startArrowhead"]> | null;
  endArrowhead?: NonNullable<DiagramEdge["endArrowhead"]> | null;
  bendPoints?: DiagramBendPoint[] | null;
} | null {
  if (
    !hasOnlyKeys(value, [
      "label",
      "colorToken",
      "startArrowhead",
      "endArrowhead",
      "bendPoints",
    ])
  ) {
    return null;
  }
  const keys = Object.keys(value);
  if (keys.length === 0) {
    return null;
  }
  const changes: {
    label?: string | null;
    colorToken?: string | null;
    startArrowhead?: NonNullable<DiagramEdge["startArrowhead"]> | null;
    endArrowhead?: NonNullable<DiagramEdge["endArrowhead"]> | null;
    bendPoints?: DiagramBendPoint[] | null;
  } = {};
  if (Object.hasOwn(value, "label")) {
    if (value.label !== null && !isLabel(value.label)) {
      return null;
    }
    changes.label = value.label as string | null;
  }
  if (Object.hasOwn(value, "colorToken")) {
    if (value.colorToken !== null && !isColorToken(value.colorToken)) {
      return null;
    }
    changes.colorToken = value.colorToken as string | null;
  }
  if (Object.hasOwn(value, "startArrowhead")) {
    if (
      value.startArrowhead !== null &&
      !isEdgeArrowhead(value.startArrowhead)
    ) {
      return null;
    }
    changes.startArrowhead = value.startArrowhead as NonNullable<
      DiagramEdge["startArrowhead"]
    > | null;
  }
  if (Object.hasOwn(value, "endArrowhead")) {
    if (value.endArrowhead !== null && !isEdgeArrowhead(value.endArrowhead)) {
      return null;
    }
    changes.endArrowhead = value.endArrowhead as NonNullable<
      DiagramEdge["endArrowhead"]
    > | null;
  }
  if (Object.hasOwn(value, "bendPoints")) {
    if (value.bendPoints === null) {
      changes.bendPoints = null;
    } else {
      if (!isValidBendPoints(value.bendPoints)) {
        return null;
      }
      changes.bendPoints = cloneBendPoints(value.bendPoints);
    }
  }
  return changes;
}

/**
 * Validates one operation envelope and its payload shape. Semantic conflicts
 * (missing target, occupied ID, dangling endpoint) stay server-authoritative
 * and are handled when the confirmed reducer applies an authoritative event.
 */
export function parseDiagramOperationValue(
  value: unknown,
): DiagramOperation | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["opId", "kind", "payload"]) ||
    !isValidOperationId(value.opId) ||
    typeof value.kind !== "string" ||
    !isRecord(value.payload)
  ) {
    return null;
  }
  const { opId, kind, payload } = value;

  if (kind === "node.create") {
    if (!hasOnlyKeys(payload, ["node"])) {
      return null;
    }
    const node = parseNode(payload.node);
    return node ? { opId, kind, payload: { node } } : null;
  }
  if (kind === "edge.create") {
    if (!hasOnlyKeys(payload, ["edge"])) {
      return null;
    }
    const edge = parseEdge(payload.edge);
    return edge ? { opId, kind, payload: { edge } } : null;
  }
  if (
    kind === "node.move" ||
    kind === "node.patch" ||
    kind === "node.delete" ||
    kind === "edge.patch" ||
    kind === "edge.delete"
  ) {
    if (!isElementId(payload.id)) {
      return null;
    }
    if (kind === "node.delete" || kind === "edge.delete") {
      return hasOnlyKeys(payload, ["id"])
        ? { opId, kind, payload: { id: payload.id } }
        : null;
    }
    if (kind === "node.move") {
      if (!hasOnlyKeys(payload, ["id", "position"])) {
        return null;
      }
      const position = parsePosition(payload.position);
      return position
        ? { opId, kind, payload: { id: payload.id, position } }
        : null;
    }
    if (
      !hasOnlyKeys(payload, ["id", "changes"]) ||
      !isRecord(payload.changes)
    ) {
      return null;
    }
    if (kind === "node.patch") {
      const changes = parseNodePatchChanges(payload.changes);
      return changes
        ? { opId, kind, payload: { id: payload.id, changes } }
        : null;
    }
    const changes = parseEdgePatchChanges(payload.changes);
    return changes
      ? { opId, kind, payload: { id: payload.id, changes } }
      : null;
  }
  return null;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function parseParticipant(value: unknown): Participant | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "connectionId",
      "userId",
      "displayName",
      "cursor",
      "nodeIds",
      "edgeIds",
    ]) ||
    !isUuid(value.connectionId) ||
    !isUuid(value.userId) ||
    typeof value.displayName !== "string" ||
    !value.displayName.trim() ||
    value.displayName.length > authLimits.displayNameMaxLength ||
    !Array.isArray(value.nodeIds) ||
    value.nodeIds.length > diagramLimits.maxNodes ||
    !Array.isArray(value.edgeIds) ||
    value.edgeIds.length > diagramLimits.maxEdges ||
    !value.nodeIds.every(isElementId) ||
    !value.edgeIds.every(isElementId)
  ) {
    return null;
  }
  const cursor = parsePosition(value.cursor);
  if (!cursor && value.cursor !== null) {
    return null;
  }
  return {
    connectionId: value.connectionId,
    userId: value.userId,
    displayName: value.displayName,
    cursor,
    nodeIds: value.nodeIds,
    edgeIds: value.edgeIds,
  };
}

function parseErrorCode(value: unknown): RealtimeErrorCode | null {
  return typeof value === "string" && ERROR_CODES.has(value)
    ? (value as RealtimeErrorCode)
    : null;
}

/**
 * Parses and validates one server frame. JSON parse failures and every
 * malformed envelope return ok:false so the caller can expose a resync state
 * without changing the confirmed graph.
 */
export function parseServerFrame(raw: string): ParsedServerFrame {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "Message must be valid JSON." };
  }
  if (!isRecord(value) || typeof value.type !== "string") {
    return { ok: false, reason: "Message must be a JSON object with a type." };
  }

  if (
    value.type === "participants" ||
    value.type === "participant" ||
    value.type === "participant-left"
  ) {
    if (isUuid(value.diagramId)) {
      const { diagramId } = value;
      if (
        value.type === "participants" &&
        hasOnlyKeys(value, [
          "type",
          "diagramId",
          "selfConnectionId",
          "participants",
        ]) &&
        isUuid(value.selfConnectionId) &&
        Array.isArray(value.participants)
      ) {
        const participants = value.participants.map(parseParticipant);
        if (participants.every((participant) => participant !== null)) {
          return {
            ok: true,
            message: {
              type: "participants",
              diagramId,
              selfConnectionId: value.selfConnectionId,
              participants,
            },
          };
        }
      }
      if (
        value.type === "participant" &&
        hasOnlyKeys(value, ["type", "diagramId", "participant"])
      ) {
        const participant = parseParticipant(value.participant);
        if (participant) {
          return {
            ok: true,
            message: { type: "participant", diagramId, participant },
          };
        }
      }
      if (
        value.type === "participant-left" &&
        hasOnlyKeys(value, ["type", "diagramId", "connectionId"]) &&
        isUuid(value.connectionId)
      ) {
        return {
          ok: true,
          message: {
            type: "participant-left",
            diagramId,
            connectionId: value.connectionId,
          },
        };
      }
    }
    // Ephemeral data can be discarded without affecting document recovery.
    return { ok: false, reason: "Invalid presence frame.", ephemeral: true };
  }

  if (value.type === "snapshot") {
    if (
      !hasOnlyKeys(value, [
        "type",
        "workspaceId",
        "diagramId",
        "version",
        "document",
      ]) ||
      typeof value.workspaceId !== "string" ||
      !UUID_PATTERN.test(value.workspaceId) ||
      typeof value.diagramId !== "string" ||
      !UUID_PATTERN.test(value.diagramId) ||
      !isVersion(value.version)
    ) {
      return { ok: false, reason: "Snapshot envelope is invalid." };
    }
    const document = parseDocument(value.document);
    if (!document || document.version !== value.version) {
      return { ok: false, reason: "Snapshot document is invalid." };
    }
    return {
      ok: true,
      message: {
        type: "snapshot",
        workspaceId: value.workspaceId,
        diagramId: value.diagramId,
        version: value.version,
        document,
      },
    };
  }

  if (value.type === "ack") {
    if (
      !hasOnlyKeys(value, ["type", "opId", "receipt", "replayed"]) ||
      !isValidOperationId(value.opId) ||
      typeof value.replayed !== "boolean" ||
      !isRecord(value.receipt) ||
      !hasOnlyKeys(value.receipt, ["operation", "version"]) ||
      !isVersion(value.receipt.version)
    ) {
      return { ok: false, reason: "Acknowledgement envelope is invalid." };
    }
    const operation = parseDiagramOperationValue(value.receipt.operation);
    if (!operation || operation.opId !== value.opId) {
      return { ok: false, reason: "Acknowledgement operation is invalid." };
    }
    return {
      ok: true,
      message: {
        type: "ack",
        opId: value.opId,
        receipt: { operation, version: value.receipt.version },
        replayed: value.replayed,
      },
    };
  }

  if (value.type === "broadcast") {
    if (
      !hasOnlyKeys(value, ["type", "opId", "version", "operation"]) ||
      !isValidOperationId(value.opId) ||
      !isVersion(value.version)
    ) {
      return { ok: false, reason: "Broadcast envelope is invalid." };
    }
    const operation = parseDiagramOperationValue(value.operation);
    if (!operation || operation.opId !== value.opId) {
      return { ok: false, reason: "Broadcast operation is invalid." };
    }
    return {
      ok: true,
      message: {
        type: "broadcast",
        opId: value.opId,
        version: value.version,
        operation,
      },
    };
  }

  if (value.type === "error") {
    if (
      !hasOnlyKeys(value, ["type", "opId", "error"]) ||
      (value.opId !== null && !isValidOperationId(value.opId)) ||
      !isRecord(value.error) ||
      !hasOnlyKeys(value.error, ["code", "message"])
    ) {
      return { ok: false, reason: "Error envelope is invalid." };
    }
    const code = parseErrorCode(value.error.code);
    if (!code || typeof value.error.message !== "string") {
      return { ok: false, reason: "Error envelope is invalid." };
    }
    return {
      ok: true,
      message: {
        type: "error",
        opId: value.opId,
        error: { code, message: value.error.message },
      },
    };
  }

  return { ok: false, reason: "Unsupported message type." };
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

/** Compares canonical operations without depending on object key order. */
export function areOperationsEqual(
  left: DiagramOperation,
  right: DiagramOperation,
): boolean {
  return (
    JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right))
  );
}
