import {
  diagramLimits,
  isDiagramEdgeSide,
  isShapeFill,
  revisionLimits,
  type CreateRevisionRequest,
  type DiagramDocument,
  type DiagramEdge,
  type DiagramNode,
  type DiagramNodeType,
  type DiagramRevisionDetail,
  type DiagramRevisionListResponse,
  type DiagramRevisionResponse,
  type DiagramRevisionSummary,
  type DiagramShapeVariant,
} from "@parley/shared";
import { documentValidationMessage } from "../diagrams/document.ts";
import { isValidBendPoints } from "../diagrams/edgeRoute.ts";
import { apiRequest, type ApiResult } from "./client.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function parseRevisionName(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.trim().length < revisionLimits.nameMinLength ||
    value.trim().length > revisionLimits.nameMaxLength
  ) {
    throw new Error("Invalid revision name");
  }
  return value;
}

function parseRevisionSourceVersion(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > diagramLimits.maxExpectedVersion
  ) {
    throw new Error("Invalid revision source version");
  }
  return value;
}

function parseRevisionAuthor(value: unknown): DiagramRevisionSummary["author"] {
  if (!isRecord(value) || typeof value.displayName !== "string") {
    throw new Error("Invalid revision author");
  }
  return {
    id: parseUuid(value.id, "revision author id"),
    displayName: value.displayName,
  };
}

/**
 * Narrows a revision summary from unknown. When an expected diagram id is
 * supplied, a revision describing a different diagram is rejected so one
 * diagram's response can never enter another diagram's state.
 */
function parseRevisionSummary(
  value: unknown,
  expectedDiagramId?: string,
): DiagramRevisionSummary {
  if (!isRecord(value)) {
    throw new Error("Invalid revision summary");
  }
  const summary: DiagramRevisionSummary = {
    id: parseUuid(value.id, "revision id"),
    diagramId: parseUuid(value.diagramId, "revision diagram id"),
    name: parseRevisionName(value.name),
    sourceVersion: parseRevisionSourceVersion(value.sourceVersion),
    author: parseRevisionAuthor(value.author),
    createdAt: parseTimestamp(value.createdAt),
  };
  if (
    expectedDiagramId !== undefined &&
    summary.diagramId !== expectedDiagramId
  ) {
    throw new Error("Revision does not match the request");
  }
  return summary;
}

/**
 * Structural narrowing of the stored v1 document. Value-level bounds (node
 * types, coordinate range, label and color limits, edge endpoints) are enforced
 * afterwards by the shared documentValidationMessage guard, which mirrors the
 * API save validation.
 */
function parseRevisionDocument(value: unknown): DiagramDocument {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges) ||
    typeof value.version !== "number" ||
    !Number.isFinite(value.version)
  ) {
    throw new Error("Invalid revision document");
  }
  const nodes = value.nodes.map((entry): DiagramNode => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      typeof entry.type !== "string" ||
      typeof entry.label !== "string" ||
      !isRecord(entry.position) ||
      typeof entry.position.x !== "number" ||
      !Number.isFinite(entry.position.x) ||
      typeof entry.position.y !== "number" ||
      !Number.isFinite(entry.position.y)
    ) {
      throw new Error("Invalid revision document node");
    }
    if (entry.shape !== undefined && typeof entry.shape !== "string") {
      throw new Error("Invalid revision document node shape");
    }
    if (
      entry.colorToken !== undefined &&
      typeof entry.colorToken !== "string"
    ) {
      throw new Error("Invalid revision document node color");
    }
    if (
      entry.cornerRounding !== undefined &&
      typeof entry.cornerRounding !== "number"
    ) {
      throw new Error("Invalid revision document node corner rounding");
    }
    if (entry.size !== undefined) {
      if (
        !isRecord(entry.size) ||
        !Object.keys(entry.size).every(
          (key) => key === "width" || key === "height",
        ) ||
        typeof entry.size.width !== "number" ||
        typeof entry.size.height !== "number" ||
        !Number.isFinite(entry.size.width) ||
        !Number.isFinite(entry.size.height)
      ) {
        throw new Error("Invalid revision document node size");
      }
    }
    const node: DiagramNode = {
      id: entry.id,
      type: entry.type as DiagramNodeType,
      position: { x: entry.position.x, y: entry.position.y },
      label: entry.label,
    };
    if (entry.shape !== undefined) {
      node.shape = entry.shape as DiagramShapeVariant;
    }
    if (entry.colorToken !== undefined) {
      node.colorToken = entry.colorToken;
    }
    if (entry.fill !== undefined) {
      if (node.type !== "shape" || !isShapeFill(entry.fill)) {
        throw new Error("Invalid revision node fill");
      }
      node.fill = entry.fill;
    }
    if (entry.cornerRounding !== undefined) {
      node.cornerRounding = entry.cornerRounding;
    }
    if (entry.size !== undefined) {
      const size = entry.size as { width: number; height: number };
      node.size = { width: size.width, height: size.height };
    }
    return node;
  });
  const edges = value.edges.map((entry): DiagramEdge => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      typeof entry.source !== "string" ||
      typeof entry.target !== "string"
    ) {
      throw new Error("Invalid revision document edge");
    }
    if (entry.label !== undefined && typeof entry.label !== "string") {
      throw new Error("Invalid revision document edge label");
    }
    if (
      entry.colorToken !== undefined &&
      typeof entry.colorToken !== "string"
    ) {
      throw new Error("Invalid revision document edge color");
    }
    if (
      entry.startArrowhead !== undefined &&
      typeof entry.startArrowhead !== "string"
    ) {
      throw new Error("Invalid revision document edge start arrowhead");
    }
    if (
      entry.endArrowhead !== undefined &&
      typeof entry.endArrowhead !== "string"
    ) {
      throw new Error("Invalid revision document edge end arrowhead");
    }
    if (
      entry.bendPoints !== undefined &&
      !isValidBendPoints(entry.bendPoints)
    ) {
      throw new Error("Invalid revision document edge bend points");
    }
    const edge: DiagramEdge = {
      id: entry.id,
      source: entry.source,
      target: entry.target,
    };
    if (entry.label !== undefined) {
      edge.label = entry.label;
    }
    if (entry.colorToken !== undefined) {
      edge.colorToken = entry.colorToken;
    }
    if (entry.startArrowhead !== undefined) {
      edge.startArrowhead = entry.startArrowhead as NonNullable<
        DiagramEdge["startArrowhead"]
      >;
    }
    if (entry.endArrowhead !== undefined) {
      edge.endArrowhead = entry.endArrowhead as NonNullable<
        DiagramEdge["endArrowhead"]
      >;
    }
    for (const side of ["sourceSide", "targetSide"] as const) {
      const selectedSide = entry[side];
      if (selectedSide === undefined) continue;
      if (!isDiagramEdgeSide(selectedSide)) {
        throw new Error("Invalid revision document edge side");
      }
      edge[side] = selectedSide;
    }
    if (entry.bendPoints !== undefined) {
      edge.bendPoints = entry.bendPoints.map((point) => ({
        x: point.x,
        y: point.y,
      }));
    }
    return edge;
  });
  return {
    schemaVersion: 1,
    version: value.version,
    nodes,
    edges,
  };
}

/**
 * Narrows a revision detail: the summary plus a structurally valid, in-bounds
 * document whose version equals the recorded sourceVersion. A snapshot whose
 * document disagrees with its own recorded version, or that fails the shared
 * document guard, is malformed and never trusted data.
 */
function parseRevisionDetail(
  value: unknown,
  expected?: { diagramId?: string; revisionId?: string },
): DiagramRevisionDetail {
  const summary = parseRevisionSummary(value, expected?.diagramId);
  const document = parseRevisionDocument(
    (value as { document?: unknown }).document,
  );
  if (document.version !== summary.sourceVersion) {
    throw new Error("Revision document version mismatch");
  }
  if (documentValidationMessage(document) !== null) {
    throw new Error("Revision document fails validation");
  }
  if (
    expected?.revisionId !== undefined &&
    summary.id !== expected.revisionId
  ) {
    throw new Error("Revision does not match the request");
  }
  return { ...summary, document };
}

function revisionsPath(workspaceId: string, diagramId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams/${encodeURIComponent(diagramId)}/revisions`;
}

function revisionPath(
  workspaceId: string,
  diagramId: string,
  revisionId: string,
): string {
  return `${revisionsPath(workspaceId, diagramId)}/${encodeURIComponent(revisionId)}`;
}

export function listRevisions(
  workspaceId: string,
  diagramId: string,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramRevisionListResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramRevisionListResponse>(
    revisionsPath(workspaceId, diagramId),
    init,
    (value: unknown): DiagramRevisionListResponse => {
      if (!isRecord(value) || !Array.isArray(value.revisions)) {
        throw new Error("Invalid revision list response");
      }
      // Server order is oldest-first by contract; the client preserves it.
      return {
        revisions: value.revisions.map((revision) =>
          parseRevisionSummary(revision, diagramId),
        ),
      };
    },
    { expectedStatus: 200 },
  );
}

/**
 * Captures an immutable snapshot of the current committed document. The body
 * carries only the name: the document, version, author and timestamp are all
 * server-derived. The echoed revision must name exactly what the caller asked
 * for (the server trims), so a response can never clear or save the wrong
 * draft.
 */
export function createRevision(
  workspaceId: string,
  diagramId: string,
  input: CreateRevisionRequest,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramRevisionResponse>> {
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ name: input.name }),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramRevisionResponse>(
    revisionsPath(workspaceId, diagramId),
    init,
    (value: unknown): DiagramRevisionResponse => {
      if (!isRecord(value)) {
        throw new Error("Invalid revision response");
      }
      const revision = parseRevisionDetail(value.revision, { diagramId });
      if (revision.name !== input.name.trim()) {
        throw new Error("Revision does not match the request");
      }
      return { revision };
    },
    { expectedStatus: 201 },
  );
}

export function getRevision(
  workspaceId: string,
  diagramId: string,
  revisionId: string,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramRevisionResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramRevisionResponse>(
    revisionPath(workspaceId, diagramId, revisionId),
    init,
    (value: unknown): DiagramRevisionResponse => {
      if (!isRecord(value)) {
        throw new Error("Invalid revision response");
      }
      return {
        revision: parseRevisionDetail(value.revision, {
          diagramId,
          revisionId,
        }),
      };
    },
    { expectedStatus: 200 },
  );
}
