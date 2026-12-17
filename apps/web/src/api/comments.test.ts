import { afterEach, describe, expect, test, vi } from "vitest";
import {
  listThreads,
  createThread,
  createReply,
  resolveThread,
} from "./comments.ts";

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const DIAGRAM_ID = "33333333-3333-4333-8333-333333333333";
const THREAD_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_THREAD_ID = "44444444-4444-4444-8444-444444444445";
const REPLY_ID = "55555555-5555-4555-8555-555555555555";
const AUTHOR_ID = "11111111-1111-4111-8111-111111111111";

const AUTHOR = { id: AUTHOR_ID, displayName: "Ada Owner" };

const THREAD = {
  id: THREAD_ID,
  diagramId: DIAGRAM_ID,
  anchor: { kind: "node", id: "device-1", label: "Router" },
  anchorAvailable: true,
  author: AUTHOR,
  body: "Why does this route to the firewall?",
  resolvedAt: null,
  resolvedBy: null,
  createdAt: "2026-12-16T10:00:00.000Z",
  replies: [],
};

const RESOLVED_THREAD = {
  ...THREAD,
  resolvedAt: "2026-12-16T12:00:00.000Z",
  resolvedBy: AUTHOR_ID,
};

const REPLY = {
  id: REPLY_ID,
  threadId: THREAD_ID,
  author: AUTHOR,
  body: "Policy traffic only.",
  createdAt: "2026-12-16T11:00:00.000Z",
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
  fieldErrors?: Record<string, string>,
): Response {
  return jsonResponse(
    { error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } },
    status,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("thread list API", () => {
  test("uses the same-origin nested GET and preserves server order", async () => {
    const newest = {
      ...THREAD,
      id: OTHER_THREAD_ID,
      createdAt: "2026-12-16T11:30:00.000Z",
    };
    const fetchMock = vi.fn(async () =>
      jsonResponse({ threads: [THREAD, newest] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await listThreads(WORKSPACE_ID, DIAGRAM_ID);

    expect(result).toEqual({
      ok: true,
      data: { threads: [THREAD, newest] },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/threads`,
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
      }),
    );
  });

  test("rejects a thread that describes a different diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          threads: [
            { ...THREAD, diagramId: "99999999-9999-4999-8999-999999999999" },
          ],
        }),
      ),
    );

    const result = await listThreads(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("maps the sanitized error envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => errorResponse(404, "NOT_FOUND", "Diagram not found.")),
    );

    const result = await listThreads(WORKSPACE_ID, DIAGRAM_ID);

    expect(result).toEqual({
      ok: false,
      error: { status: 404, code: "NOT_FOUND", message: "Diagram not found." },
    });
  });

  test("rejects a malformed successful response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ threads: [{ id: THREAD_ID }] })),
    );

    const result = await listThreads(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("thread create API", () => {
  test("posts the anchor and body to the nested route and requires 201", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ thread: THREAD }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await createThread(WORKSPACE_ID, DIAGRAM_ID, {
      anchorKind: "node",
      anchorId: "device-1",
      body: "  Why does this route to the firewall?  ",
    });

    expect(result).toEqual({ ok: true, data: { thread: THREAD } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/threads`,
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
    expect(capturedInit?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      anchorKind: "node",
      anchorId: "device-1",
      body: "  Why does this route to the firewall?  ",
    });
  });

  test("surfaces the server field errors for an unusable anchor", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "Check the highlighted fields.",
          {
            anchorId: "Anchor the thread to an element in this diagram.",
          },
        ),
      ),
    );

    const result = await createThread(WORKSPACE_ID, DIAGRAM_ID, {
      anchorKind: "edge",
      anchorId: "gone",
      body: "hello",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: {
          anchorId: "Anchor the thread to an element in this diagram.",
        },
      },
    });
  });

  test("rejects a created thread that describes a different diagram", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            thread: {
              ...THREAD,
              diagramId: "99999999-9999-4999-8999-999999999999",
            },
          },
          201,
        ),
      ),
    );

    const result = await createThread(WORKSPACE_ID, DIAGRAM_ID, {
      anchorKind: "node",
      anchorId: "device-1",
      body: "hello",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("rejects a created thread anchored to a different element", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            thread: {
              ...THREAD,
              anchor: { kind: "edge", id: "link-9", label: "Other link" },
            },
          },
          201,
        ),
      ),
    );

    const result = await createThread(WORKSPACE_ID, DIAGRAM_ID, {
      anchorKind: "node",
      anchorId: "device-1",
      body: "hello",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("thread reply API", () => {
  test("posts the reply body to the nested thread route", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ reply: REPLY }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await createReply(WORKSPACE_ID, DIAGRAM_ID, THREAD_ID, {
      body: "Policy traffic only.",
    });

    expect(result).toEqual({ ok: true, data: { reply: REPLY } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/threads/${THREAD_ID}/replies`,
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      body: "Policy traffic only.",
    });
  });

  test("rejects a reply that references a different thread", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ reply: { ...REPLY, threadId: OTHER_THREAD_ID } }, 201),
      ),
    );

    const result = await createReply(WORKSPACE_ID, DIAGRAM_ID, THREAD_ID, {
      body: "hello",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("thread resolve API", () => {
  test("posts an empty JSON body to the resolve route and requires 200", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ thread: RESOLVED_THREAD }, 200);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await resolveThread(WORKSPACE_ID, DIAGRAM_ID, THREAD_ID);

    expect(result).toEqual({ ok: true, data: { thread: RESOLVED_THREAD } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/diagrams/${DIAGRAM_ID}/threads/${THREAD_ID}/resolve`,
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
    expect(capturedInit?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({});
  });

  test("rejects a resolved thread with an unrelated id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { thread: { ...RESOLVED_THREAD, id: OTHER_THREAD_ID } },
          200,
        ),
      ),
    );

    const result = await resolveThread(WORKSPACE_ID, DIAGRAM_ID, THREAD_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("comment API transport failures", () => {
  test("maps network failures to the sanitized network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );

    const result = await listThreads(WORKSPACE_ID, DIAGRAM_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("NETWORK_ERROR");
      expect(result.error.status).toBe(0);
    }
  });

  test("treats an unexpected success status as an invalid response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ thread: THREAD }, 200)),
    );

    const result = await createThread(WORKSPACE_ID, DIAGRAM_ID, {
      anchorKind: "node",
      anchorId: "device-1",
      body: "hello",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});
