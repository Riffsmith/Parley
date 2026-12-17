import {
  decisionLimits,
  diagramLimits,
  revisionLimits,
  type CreateDiagramDecisionRequest,
  type DecisionAuthor,
  type DecisionRevisionReference,
  type DiagramDecision,
  type DiagramDecisionListResponse,
  type DiagramDecisionResponse,
} from "@parley/shared";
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

/**
 * Narrows a bounded string field. The bound applies to the trimmed value
 * because the API trims before persisting; the raw string is returned.
 */
function parseBoundedText(
  value: unknown,
  field: string,
  minLength: number,
  maxLength: number,
): string {
  if (
    typeof value !== "string" ||
    value.trim().length < minLength ||
    value.trim().length > maxLength
  ) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

function parseDecisionAuthor(value: unknown): DecisionAuthor {
  if (!isRecord(value) || typeof value.displayName !== "string") {
    throw new Error("Invalid decision author");
  }
  return {
    id: parseUuid(value.id, "decision author id"),
    displayName: value.displayName,
  };
}

function parseDecisionSourceVersion(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > diagramLimits.maxExpectedVersion
  ) {
    throw new Error("Invalid decision revision source version");
  }
  return value;
}

/**
 * Narrows the optional linked revision reference from unknown. The decision
 * contract never embeds a snapshot document, so only the three reference
 * fields are kept and any extra keys are dropped.
 */
function parseDecisionRevision(
  value: unknown,
): DecisionRevisionReference | null {
  if (value === null) {
    return null;
  }
  if (!isRecord(value)) {
    throw new Error("Invalid decision revision reference");
  }
  return {
    id: parseUuid(value.id, "decision revision id"),
    name: parseBoundedText(
      value.name,
      "decision revision name",
      revisionLimits.nameMinLength,
      revisionLimits.nameMaxLength,
    ),
    sourceVersion: parseDecisionSourceVersion(value.sourceVersion),
  };
}

/**
 * Narrows a decision note from unknown. When an expected diagram id is
 * supplied, a note describing a different diagram is rejected so one
 * diagram's response can never enter another diagram's state.
 */
function parseDecision(
  value: unknown,
  expectedDiagramId?: string,
): DiagramDecision {
  if (!isRecord(value)) {
    throw new Error("Invalid decision");
  }
  const decision: DiagramDecision = {
    id: parseUuid(value.id, "decision id"),
    diagramId: parseUuid(value.diagramId, "decision diagram id"),
    title: parseBoundedText(
      value.title,
      "decision title",
      decisionLimits.titleMinLength,
      decisionLimits.titleMaxLength,
    ),
    explanation: parseBoundedText(
      value.explanation,
      "decision explanation",
      decisionLimits.explanationMinLength,
      decisionLimits.explanationMaxLength,
    ),
    author: parseDecisionAuthor(value.author),
    revision: parseDecisionRevision(value.revision),
    createdAt: parseTimestamp(value.createdAt),
  };
  if (
    expectedDiagramId !== undefined &&
    decision.diagramId !== expectedDiagramId
  ) {
    throw new Error("Decision does not match the request");
  }
  return decision;
}

function decisionsPath(workspaceId: string, diagramId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/diagrams/${encodeURIComponent(diagramId)}/decisions`;
}

export function listDecisions(
  workspaceId: string,
  diagramId: string,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramDecisionListResponse>> {
  const init: RequestInit = {
    method: "GET",
    headers: { accept: "application/json" },
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramDecisionListResponse>(
    decisionsPath(workspaceId, diagramId),
    init,
    (value: unknown): DiagramDecisionListResponse => {
      if (!isRecord(value) || !Array.isArray(value.decisions)) {
        throw new Error("Invalid decision list response");
      }
      // Server order is newest-first by contract; the client preserves it.
      return {
        decisions: value.decisions.map((decision) =>
          parseDecision(decision, diagramId),
        ),
      };
    },
    { expectedStatus: 200 },
  );
}

/**
 * Records a decision note. The body carries only what the S10A contract
 * allows: the title and explanation, plus revisionId only when a non-empty
 * string was supplied. The echoed note must be the one the composer asked
 * for (the server trims), including the revision link, so a response can
 * never clear the wrong draft.
 */
export function createDecision(
  workspaceId: string,
  diagramId: string,
  input: CreateDiagramDecisionRequest,
  signal?: AbortSignal,
): Promise<ApiResult<DiagramDecisionResponse>> {
  const requestedRevisionId =
    typeof input.revisionId === "string" && input.revisionId.length > 0
      ? input.revisionId
      : undefined;
  const body: { title: string; explanation: string; revisionId?: string } = {
    title: input.title,
    explanation: input.explanation,
  };
  // Omit the revisionId key entirely when there is no link so the S10A body
  // never carries undefined or null for the field.
  if (requestedRevisionId !== undefined) {
    body.revisionId = requestedRevisionId;
  }
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify(body),
  };
  if (signal) {
    init.signal = signal;
  }
  return apiRequest<DiagramDecisionResponse>(
    decisionsPath(workspaceId, diagramId),
    init,
    (value: unknown): DiagramDecisionResponse => {
      if (!isRecord(value)) {
        throw new Error("Invalid decision response");
      }
      const decision = parseDecision(value.decision, diagramId);
      if (
        decision.title !== input.title.trim() ||
        decision.explanation !== input.explanation.trim()
      ) {
        throw new Error("Decision does not match the request");
      }
      if (requestedRevisionId === undefined) {
        if (decision.revision !== null) {
          throw new Error("Decision does not match the request");
        }
      } else if (
        decision.revision === null ||
        decision.revision.id !== requestedRevisionId
      ) {
        throw new Error("Decision does not match the request");
      }
      return { decision };
    },
    { expectedStatus: 201 },
  );
}
