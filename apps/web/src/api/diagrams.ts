import {
  diagramLimits,
  isDiagramEdgeSide,
  isShapeFill,
  type CreateDiagramRequest,
  type DiagramDetail,
  type DiagramDocument,
  type DiagramEdge,
  type DiagramListResponse,
  type DiagramNode,
  type DiagramNodeType,
  type DiagramResponse,
  type DiagramSummary,
  type RenameDiagramRequest,
  type SaveDiagramRequest,
} from "@parley/shared";
import { apiRequest, type ApiResult } from "./client.ts";
import {
  isShapeVariant,
  isValidCornerRounding,
} from "../diagrams/shapeGeometry.ts";
import { isEdgeArrowhead } from "../diagrams/edgeArrowheads.ts";
import { cloneBendPoints, isValidBendPoints } from "../diagrams/edgeRoute.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

function parseTimestamp(value: unknown): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new Error("Invalid timestamp");
  }
  return value;
}

function parseDocumentVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error("Invalid document version");
  }
  return value;
}

function parseDiagramNode(value: unknown): DiagramNode {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    value.id.length === 0 ||
    typeof value.type !== "string" ||
    !NODE_TYPES.has(value.type) ||
    typeof value.label !== "string" ||
    !isRecord(value.position) ||
    typeof value.position.x !== "number" ||
    !Number.isFinite(value.position.x) ||
    typeof value.position.y !== "number" ||
    !Number.isFinite(value.position.y)
  ) {
    throw new Error("Invalid diagram node");
  }
  const node: DiagramNode = {
    id: value.id,
    type: value.type as DiagramNodeType,
    position: { x: value.position.x, y: value.position.y },
    label: value.label,
  };
  if (value.shape !== undefined) {
    if (!isShapeVariant(value.shape)) {
      throw new Error("Invalid diagram node shape");
    }
    node.shape = value.shape;
  }
  if (value.cornerRounding !== undefined) {
    if (
      node.shape === undefined ||
      node.shape === "ellipse" ||
      !isValidCornerRounding(value.cornerRounding)
    ) {
      throw new Error("Invalid diagram node corner rounding");
    }
    node.cornerRounding = value.cornerRounding;
  }
  if (value.colorToken !== undefined) {
    if (typeof value.colorToken !== "string") {
      throw new Error("Invalid diagram node color");
    }
    node.colorToken = value.colorToken;
  }
  if (value.fill !== undefined) {
    if (node.type !== "shape" || !isShapeFill(value.fill)) {
      throw new Error("Invalid node fill");
    }
    node.fill = value.fill;
  }
  return node;
}

function parseDiagramEdge(value: unknown): DiagramEdge {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    value.id.length === 0 ||
    typeof value.source !== "string" ||
    value.source.length === 0 ||
    typeof value.target !== "string" ||
    value.target.length === 0
  ) {
    throw new Error("Invalid diagram edge");
  }
  const edge: DiagramEdge = {
    id: value.id,
    source: value.source,
    target: value.target,
  };
  if (value.label !== undefined) {
    if (typeof value.label !== "string") {
      throw new Error("Invalid diagram edge label");
    }
    edge.label = value.label;
  }
  if (value.colorToken !== undefined) {
    if (typeof value.colorToken !== "string") {
      throw new Error("Invalid diagram edge color");
    }
    edge.colorToken = value.colorToken;
  }
  if (value.startArrowhead !== undefined) {
    if (!isEdgeArrowhead(value.startArrowhead)) {
      throw new Error("Invalid diagram edge start arrowhead");
    }
    edge.startArrowhead = value.startArrowhead;
  }
  if (value.endArrowhead !== undefined) {
    if (!isEdgeArrowhead(value.endArrowhead)) {
      throw new Error("Invalid diagram edge end arrowhead");
    }
    edge.endArrowhead = value.endArrowhead;
  }
  for (const side of ["sourceSide", "targetSide"] as const) {
    const selectedSide = value[side];
    if (selectedSide === undefined) continue;
    if (!isDiagramEdgeSide(selectedSide)) {
      throw new Error("Invalid diagram edge side");
    }
    edge[side] = selectedSide;
  }
  if (value.bendPoints !== undefined) {
    if (!isValidBendPoints(value.bendPoints)) {
      throw new Error("Invalid diagram edge bend points");
    }
    edge.bendPoints = cloneBendPoints(value.bendPoints);
  }
  return edge;
}

function parseDiagramDocument(value: unknown): DiagramDocument {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges)
  ) {
    throw new Error("Invalid diagram document");
  }
  return {
    schemaVersion: 1,
    version: parseDocumentVersion(value.version),
    nodes: value.nodes.map(parseDiagramNode),
    edges: value.edges.map(parseDiagramEdge),
  };
}

function parseDiagramSummary(value: unknown): DiagramSummary {
  if (
    !isRecord(value) ||
    typeof value.name !== "string" ||
    value.name.trim().length < diagramLimits.nameMinLength ||
    value.name.length > diagramLimits.nameMaxLength
  ) {
    throw new Error("Invalid diagram summary");
  }
  return {
    id: parseUuid(value.id, "diagram id"),
    workspaceId: parseUuid(value.workspaceId, "diagram workspace id"),
    name: value.name,
    createdBy: parseUuid(value.createdBy, "diagram creator id"),
    version: parseDocumentVersion(value.version),
    createdAt: parseTimestamp(value.createdAt),
    updatedAt: parseTimestamp(value.updatedAt),
  };
}

function parseDiagramDetail(value: unknown): DiagramDetail {
  const summary = parseDiagramSummary(value);
  const document = parseDiagramDocument(
    (value as { document?: unknown }).document,
  );
  if (document.version !== summary.version) {
    throw new Error("Diagram document version mismatch");
  }
  return { ...summary, document };
}

/**
 * Response identifiers that must match the request. The nested retrieval
 * response must describe exactly the requested diagram; a mismatch is treated
 * as a malformed response, never as trusted data. Creation checks the parent
 * workspace only, because the server generates the diagram id.
 */
function parseDiagramResponseFor(expected: {
  workspaceId?: string;
  diagramId?: string;
}): (value: unknown) => DiagramResponse {
  return (value: unknown): DiagramResponse => {
    if (!isRecord(value)) {
      throw new Error("Invalid diagram response");
    }
    const diagram = parseDiagramDetail(value.diagram);
    if (
      (expected.workspaceId !== undefined &&
        diagram.workspaceId !== expected.workspaceId) ||
      (expected.diagramId !== undefined && diagram.id !== expected.diagramId)
    ) {
      throw new Error("Diagram response does not match the request");
    }
    return { diagram };
  };
}

export function listDiagrams(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramListResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramListResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams`,
    init,
    (value: unknown): DiagramListResponse => {
      if (!isRecord(value) || !Array.isArray(value.diagrams)) {
        throw new Error("Invalid diagram list response");
      }
      return {
        diagrams: value.diagrams.map(parseDiagramSummary),
      };
    },
    { expectedStatus: 200 },
  );
}

export function createDiagram(
  workspaceId: string,
  input: CreateDiagramRequest,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramResponse>> {
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ name: input.name.trim() }),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams`,
    init,
    parseDiagramResponseFor({ workspaceId }),
    { expectedStatus: 201 },
  );
}

export function getDiagram(
  workspaceId: string,
  diagramId: string,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams/${encodeURIComponent(diagramId)}`,
    init,
    parseDiagramResponseFor({ workspaceId, diagramId }),
    { expectedStatus: 200 },
  );
}

export function renameDiagram(
  workspaceId: string,
  diagramId: string,
  input: RenameDiagramRequest,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramResponse>> {
  const init: RequestInit = {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ name: input.name.trim() }),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams/${encodeURIComponent(diagramId)}`,
    init,
    parseDiagramResponseFor({ workspaceId, diagramId }),
    { expectedStatus: 200 },
  );
}

/**
 * Permanent diagram deletion. Only a 204 response counts as deleted; every
 * error envelope (including 403/404/409 or a failed transaction) is returned
 * to the caller unchanged.
 */
export function deleteDiagram(
  workspaceId: string,
  diagramId: string,
  signal?: AbortSignal,
): Promise<ApiResult<void>> {
  const init: RequestInit = {
    method: "DELETE",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    // The origin guard requires JSON content type on unsafe methods; an empty
    // JSON object keeps the DELETE body valid JSON.
    body: JSON.stringify({}),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<void>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams/${encodeURIComponent(diagramId)}`,
    init,
    () => undefined,
    { expectedStatus: 204 },
  );
}

/**
 * Explicit full-document save. The body is exactly {document}; document.version
 * is the last committed version the client loaded. Only a 200 response with the
 * requested identifiers and exactly the next version counts as saved.
 */
export function saveDiagram(
  workspaceId: string,
  diagramId: string,
  document: DiagramDocument,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramResponse>> {
  const expectedVersion = document.version;
  const init: RequestInit = {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ document } satisfies SaveDiagramRequest),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams/${encodeURIComponent(diagramId)}`,
    init,
    (value: unknown): DiagramResponse => {
      const response = parseDiagramResponseFor({ workspaceId, diagramId })(
        value,
      );
      if (
        response.diagram.version !== expectedVersion + 1 ||
        response.diagram.document.version !== expectedVersion + 1
      ) {
        throw new Error("Diagram save response did not advance the version");
      }
      return response;
    },
    { expectedStatus: 200 },
  );
}
