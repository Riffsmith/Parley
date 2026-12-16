import { afterEach, describe, expect, test, vi } from "vitest";
import type { DiagramDocument } from "@parley/shared";
import { saveDiagram } from "./diagrams.ts";

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const DIAGRAM_ID = "33333333-3333-4333-8333-333333333333";
const CREATOR_ID = "11111111-1111-4111-8111-111111111111";

const DOCUMENT: DiagramDocument = {
  schemaVersion: 1,
  version: 4,
  nodes: [
    {
      id: "node-router",
      type: "router",
      position: { x: 12.5, y: -4 },
      label: "Core router",
    },
    {
      id: "node-shape",
      type: "shape",
      position: { x: 240, y: 80 },
      label: "Zone",
      shape: "rectangle",
      colorToken: "accent",
    },
  ],
  edges: [
    {
      id: "edge-main",
      source: "node-router",
      target: "node-shape",
      label: "HTTPS",
    },
  ],
};

const COMMITTED_DOCUMENT: DiagramDocument = {
  ...DOCUMENT,
  version: 5,
};

const DIAGRAM_DETAIL = {
  id: DIAGRAM_ID,
  workspaceId: WORKSPACE_ID,
  name: "Checkout topology",
  createdBy: CREATOR_ID,
  version: 5,
  createdAt: "2026-12-15T10:00:00.000Z",
  updatedAt: "2026-12-16T11:00:00.000Z",
  document: COMMITTED_DOCUMENT,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
): Response {
  return jsonResponse({ error: { code, message } }, status);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("diagram save API", () => {
  test("sends exactly {document} to the nested PUT and accepts the committed version", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ diagram: DIAGRAM_DETAIL });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await saveDiagram(WORKSPACE_ID, DIAGRAM_ID, DOCUMENT);

    expect(result).toEqual({ ok: true, data: { diagram: DIAGRAM_DETAIL } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}`,
      expect.objectContaining({
        method: "PUT",
        credentials: "same-origin",
      }),
    );
    expect(capturedInit?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      document: DOCUMENT,
    });
    // No viewport, selection or other client-only state may cross the wire.
    expect(Object.keys(JSON.parse(String(capturedInit?.body)))).toEqual([
      "document",
    ]);
    expect(
      Object.keys(JSON.parse(String(capturedInit?.body)).document),
    ).toEqual(["schemaVersion", "version", "nodes", "edges"]);
  });

  test("rejects a successful response with the wrong status or no version advance", async () => {
    const cases: { body: unknown; status: number }[] = [
      { body: { diagram: DIAGRAM_DETAIL }, status: 201 },
      {
        body: {
          diagram: {
            ...DIAGRAM_DETAIL,
            version: 4,
            document: { ...COMMITTED_DOCUMENT, version: 4 },
          },
        },
        status: 200,
      },
      {
        body: {
          diagram: {
            ...DIAGRAM_DETAIL,
            version: 6,
            document: { ...COMMITTED_DOCUMENT, version: 6 },
          },
        },
        status: 200,
      },
    ];

    for (const { body, status } of cases) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonResponse(body, status)),
      );
      const result = await saveDiagram(WORKSPACE_ID, DIAGRAM_ID, DOCUMENT);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("INVALID_RESPONSE");
      }
    }
  });

  test("rejects a committed response for another diagram or workspace", async () => {
    const bodies: unknown[] = [
      {
        diagram: {
          ...DIAGRAM_DETAIL,
          id: "44444444-4444-4444-8444-444444444444",
        },
      },
      {
        diagram: {
          ...DIAGRAM_DETAIL,
          workspaceId: "55555555-5555-4555-8555-555555555555",
        },
      },
    ];

    for (const body of bodies) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonResponse(body)),
      );
      const result = await saveDiagram(WORKSPACE_ID, DIAGRAM_ID, DOCUMENT);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("INVALID_RESPONSE");
      }
    }
  });

  test("maps stale-version conflicts and validation failures without claiming a save", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(
          409,
          "VERSION_CONFLICT",
          "This diagram changed since you loaded it. Reload and try again.",
        ),
      ),
    );
    const conflict = await saveDiagram(WORKSPACE_ID, DIAGRAM_ID, DOCUMENT);
    expect(conflict).toEqual({
      ok: false,
      error: {
        status: 409,
        code: "VERSION_CONFLICT",
        message:
          "This diagram changed since you loaded it. Reload and try again.",
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(400, "VALIDATION_ERROR", "Check the highlighted fields."),
      ),
    );
    const invalid = await saveDiagram(WORKSPACE_ID, DIAGRAM_ID, DOCUMENT);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error.status).toBe(400);
      expect(invalid.error.code).toBe("VALIDATION_ERROR");
    }
  });

  test("maps payload, access, auth and transport failures", async () => {
    const cases = [
      { status: 413, code: "PAYLOAD_TOO_LARGE", message: "Too large." },
      { status: 404, code: "NOT_FOUND", message: "Diagram not found." },
      { status: 401, code: "UNAUTHENTICATED", message: "Sign in to continue." },
      { status: 500, code: "INTERNAL_ERROR", message: "Something failed." },
    ];

    for (const item of cases) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => errorResponse(item.status, item.code, item.message)),
      );
      const result = await saveDiagram(WORKSPACE_ID, DIAGRAM_ID, DOCUMENT);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toMatchObject({
          status: item.status,
          code: item.code,
        });
      }
    }

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    const network = await saveDiagram(WORKSPACE_ID, DIAGRAM_ID, DOCUMENT);
    expect(network.ok).toBe(false);
    if (!network.ok) {
      expect(network.error.status).toBe(0);
      expect(network.error.code).toBe("NETWORK_ERROR");
    }
  });
});
