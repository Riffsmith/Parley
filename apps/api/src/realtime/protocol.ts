import type {
  RealtimeErrorCode,
  RealtimePresenceMessage,
} from "@parley/shared";
import { isUuid } from "../workspaces/validation.ts";

// Mirrors realtimeLimits in @parley/shared. The API keeps the runtime value
// local because Node executes server sources directly.
export const REALTIME_MAX_FRAME_BYTES = 64 * 1024;

// WebSocket close code used when a live session expires or is revoked.
export const REALTIME_SESSION_CLOSE_CODE = 4401;

// WebSocket close code sent after a diagram is permanently deleted. Clients
// treat this close as terminal so they never reconnect to a missing diagram.
export const REALTIME_DIAGRAM_DELETED_CLOSE_CODE = 4404;

// WebSocket close code sent when a workspace member's membership is removed.
// The diagram may still exist for others, so clients distinguish this terminal
// access loss from deletion and never reconnect from the affected editor.
export const REALTIME_ACCESS_REVOKED_CLOSE_CODE = 4403;

export type ParsedClientMessage =
  | { type: "join"; workspaceId: string; diagramId: string }
  | { type: "leave" }
  | RealtimePresenceMessage
  | { type: "operation"; operation: Record<string, unknown> };

export type ParseClientMessageResult =
  | { ok: true; message: ParsedClientMessage }
  | {
      ok: false;
      opId: string | null;
      code: RealtimeErrorCode;
      message: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Match the document limits in @parley/shared.
function isCursorCoordinate(value: unknown): value is number {
  return typeof value === "number" && Math.abs(value) <= 1_000_000;
}

function isSelection(value: unknown, limit: number): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= limit &&
    value.every(
      (id: unknown) =>
        typeof id === "string" && id.trim().length > 0 && id.length <= 128,
    ) &&
    new Set(value).size === value.length
  );
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

/**
 * Extracts an operation ID for error correlation without trusting the rest of
 * the message. A malformed operation can still receive an error tied to its
 * opId so the client can reconcile the pending edit.
 */
export function extractOpId(value: unknown): string | null {
  if (!isRecord(value)) {
    return null;
  }
  const operation = value.operation;
  if (isRecord(operation) && typeof operation.opId === "string") {
    return operation.opId;
  }
  return null;
}

/**
 * Parses one text frame into a supported client message. Unknown keys,
 * malformed JSON and unsupported types are rejected without closing the
 * socket; the caller sends a correlated error and keeps the connection open.
 */
export function parseClientMessage(raw: string): ParseClientMessageResult {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      opId: null,
      code: "INVALID_MESSAGE",
      message: "Message must be valid JSON.",
    };
  }
  if (!isRecord(value) || typeof value.type !== "string") {
    return {
      ok: false,
      opId: null,
      code: "INVALID_MESSAGE",
      message: "Message must be a JSON object with a type.",
    };
  }
  const opId = extractOpId(value);

  if (value.type === "join") {
    if (
      !hasOnlyKeys(value, ["type", "workspaceId", "diagramId"]) ||
      typeof value.workspaceId !== "string" ||
      typeof value.diagramId !== "string" ||
      !isUuid(value.workspaceId) ||
      !isUuid(value.diagramId)
    ) {
      return {
        ok: false,
        opId: null,
        code: "INVALID_MESSAGE",
        message: "Join requires valid workspaceId and diagramId.",
      };
    }
    return {
      ok: true,
      message: {
        type: "join",
        workspaceId: value.workspaceId,
        diagramId: value.diagramId,
      },
    };
  }

  if (value.type === "leave") {
    if (!hasOnlyKeys(value, ["type"])) {
      return {
        ok: false,
        opId: null,
        code: "INVALID_MESSAGE",
        message: "Leave accepts no additional fields.",
      };
    }
    return { ok: true, message: { type: "leave" } };
  }

  if (value.type === "presence") {
    const { cursor, nodeIds, edgeIds } = value;
    if (
      hasOnlyKeys(value, ["type", "cursor", "nodeIds", "edgeIds"]) &&
      (cursor === null ||
        (isRecord(cursor) &&
          hasOnlyKeys(cursor, ["x", "y"]) &&
          isCursorCoordinate(cursor.x) &&
          isCursorCoordinate(cursor.y))) &&
      isSelection(nodeIds, 500) &&
      isSelection(edgeIds, 1000)
    ) {
      return {
        ok: true,
        message: {
          type: "presence",
          cursor:
            cursor === null
              ? null
              : { x: cursor.x as number, y: cursor.y as number },
          nodeIds,
          edgeIds,
        },
      };
    }
    return {
      ok: false,
      opId: null,
      code: "INVALID_MESSAGE",
      message: "Presence payload is invalid.",
    };
  }

  if (value.type === "operation") {
    if (
      !hasOnlyKeys(value, ["type", "operation"]) ||
      !isRecord(value.operation)
    ) {
      return {
        ok: false,
        opId,
        code: "INVALID_MESSAGE",
        message: "Operation messages require an operation object.",
      };
    }
    return {
      ok: true,
      message: { type: "operation", operation: value.operation },
    };
  }

  return {
    ok: false,
    opId,
    code: "INVALID_MESSAGE",
    message: "Unsupported message type.",
  };
}
