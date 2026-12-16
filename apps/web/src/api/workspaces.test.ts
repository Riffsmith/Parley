import { afterEach, describe, expect, test, vi } from "vitest";
import { createWorkspace, getWorkspace, listWorkspaces } from "./workspaces.ts";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const SHARED_WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";

const OWNED_WORKSPACE = {
  id: WORKSPACE_ID,
  name: "Network review",
  ownerId: OWNER_ID,
  role: "owner" as const,
  createdAt: "2026-12-15T10:00:00.000Z",
  updatedAt: "2026-12-16T11:00:00.000Z",
};

const SHARED_WORKSPACE = {
  id: SHARED_WORKSPACE_ID,
  name: "Architecture review",
  ownerId: "44444444-4444-4444-8444-444444444444",
  role: "member" as const,
  createdAt: "2026-12-14T10:00:00.000Z",
  updatedAt: "2026-12-15T11:00:00.000Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("workspace list API", () => {
  test("uses the authenticated same-origin GET and preserves server order", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        workspaces: [OWNED_WORKSPACE, SHARED_WORKSPACE],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await listWorkspaces();

    expect(result).toEqual({
      ok: true,
      data: { workspaces: [OWNED_WORKSPACE, SHARED_WORKSPACE] },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/workspaces",
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
      }),
    );
  });

  test("maps the sanitized error envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Check the highlighted fields.",
              fieldErrors: { name: "Enter a workspace name." },
            },
          },
          400,
        ),
      ),
    );

    const result = await listWorkspaces();

    expect(result).toEqual({
      ok: false,
      error: {
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: { name: "Enter a workspace name." },
      },
    });
  });

  test("rejects a malformed successful response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ workspaces: [{ name: "Missing fields" }] }),
      ),
    );

    const result = await listWorkspaces();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("workspace create API", () => {
  test("posts trimmed JSON and requires a 201 response", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ workspace: OWNED_WORKSPACE }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await createWorkspace({ name: "  Network review  " });

    expect(result).toEqual({
      ok: true,
      data: { workspace: OWNED_WORKSPACE },
    });
    expect(capturedInit?.method).toBe("POST");
    expect(capturedInit?.credentials).toBe("same-origin");
    expect(capturedInit?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      name: "Network review",
    });
  });

  test("rejects a successful non-201 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ workspace: OWNED_WORKSPACE }, 200)),
    );

    const result = await createWorkspace({ name: "Network review" });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("workspace detail API", () => {
  test("requests the encoded workspace path and narrows the response", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ workspace: OWNED_WORKSPACE }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await getWorkspace(WORKSPACE_ID);

    expect(result).toEqual({
      ok: true,
      data: { workspace: OWNED_WORKSPACE },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}`,
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
      }),
    );
  });

  test("rejects a response describing another workspace", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ workspace: SHARED_WORKSPACE })),
    );

    const result = await getWorkspace(WORKSPACE_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("surfaces session expiry without treating it as a network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: "UNAUTHENTICATED",
              message: "Sign in to continue.",
            },
          },
          401,
        ),
      ),
    );

    const result = await getWorkspace(WORKSPACE_ID);

    expect(result).toEqual({
      ok: false,
      error: {
        status: 401,
        code: "UNAUTHENTICATED",
        message: "Sign in to continue.",
      },
    });
  });
});

describe("shared API failures", () => {
  test("maps a network failure to a safe error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("down"))),
    );

    const result = await listWorkspaces();

    expect(result).toEqual({
      ok: false,
      error: {
        status: 0,
        code: "NETWORK_ERROR",
        message:
          "Unable to reach the server. Check that the API is running and try again.",
      },
    });
  });

  test("distinguishes an aborted request", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(abortError)),
    );

    const result = await listWorkspaces();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("REQUEST_ABORTED");
    }
  });
});
