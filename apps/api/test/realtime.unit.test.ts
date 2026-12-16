import { describe, expect, test } from "vitest";
import { realtimeLimits } from "@parley/shared";
import {
  REALTIME_MAX_FRAME_BYTES,
  extractOpId,
  parseClientMessage,
} from "../src/realtime/protocol.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";

describe("realtime client message parsing", () => {
  test("accepts join, leave and operation envelopes", () => {
    expect(
      parseClientMessage(
        JSON.stringify({
          type: "join",
          workspaceId: WORKSPACE_ID,
          diagramId: DIAGRAM_ID,
        }),
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "join",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
      },
    });
    expect(parseClientMessage(JSON.stringify({ type: "leave" }))).toEqual({
      ok: true,
      message: { type: "leave" },
    });
    const operation = {
      opId: "op-1",
      kind: "node.patch",
      payload: { id: "node-core", changes: { label: "Core" } },
    };
    expect(
      parseClientMessage(JSON.stringify({ type: "operation", operation })),
    ).toEqual({
      ok: true,
      message: { type: "operation", operation },
    });
  });

  test("rejects malformed JSON and unsupported shapes with INVALID_MESSAGE", () => {
    const cases: unknown[] = [
      "{not json",
      "[]",
      "null",
      JSON.stringify({}),
      JSON.stringify({ type: "unknown" }),
      JSON.stringify({ type: "leave", extra: true }),
      JSON.stringify({
        type: "join",
        workspaceId: "not-a-uuid",
        diagramId: DIAGRAM_ID,
      }),
      JSON.stringify({
        type: "join",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        extra: true,
      }),
      JSON.stringify({ type: "operation", operation: "not-an-object" }),
      JSON.stringify({ type: "operation", operation: [], opId: "x" }),
    ];
    for (const raw of cases) {
      const result = parseClientMessage(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INVALID_MESSAGE");
      }
    }
  });

  test("correlates malformed operation envelopes to a supplied opId", () => {
    const result = parseClientMessage(
      JSON.stringify({
        type: "operation",
        operation: { opId: "op-7", kind: "node.patch" },
        extra: true,
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      opId: "op-7",
      code: "INVALID_MESSAGE",
    });
    expect(extractOpId({ operation: { opId: "op-8" } })).toBe("op-8");
    expect(extractOpId({ operation: { opId: 8 } })).toBeNull();
    expect(extractOpId(null)).toBeNull();
  });
});

describe("mirrored realtime limits", () => {
  test("API frame limit matches the shared realtimeLimits contract", () => {
    expect(REALTIME_MAX_FRAME_BYTES).toBe(realtimeLimits.maxFrameBytes);
  });
});
