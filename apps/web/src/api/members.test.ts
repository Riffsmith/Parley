import { afterEach, describe, expect, test, vi } from "vitest";
import { addMember, listMembers } from "./members.ts";

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "33333333-3333-4333-8333-333333333333";

const OWNER = {
  userId: OWNER_ID,
  email: "owner@example.com",
  displayName: "Ada Owner",
  role: "owner" as const,
  joinedAt: "2026-12-14T10:00:00.000Z",
};

const MEMBER = {
  userId: MEMBER_ID,
  email: "member@example.com",
  displayName: "Bo Member",
  role: "member" as const,
  joinedAt: "2026-12-15T11:00:00.000Z",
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

describe("member list API", () => {
  test("uses the same-origin GET and preserves server order", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ members: [OWNER, MEMBER] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await listMembers(WORKSPACE_ID);

    expect(result).toEqual({
      ok: true,
      data: { members: [OWNER, MEMBER] },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/members`,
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
        errorResponse(404, "NOT_FOUND", "Workspace not found."),
      ),
    );

    const result = await listMembers(WORKSPACE_ID);

    expect(result).toEqual({
      ok: false,
      error: {
        status: 404,
        code: "NOT_FOUND",
        message: "Workspace not found.",
      },
    });
  });

  test("rejects a malformed successful response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ members: [{ email: "x" }] })),
    );

    const result = await listMembers(WORKSPACE_ID);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("member add API", () => {
  test("posts the normalized email and requires a 201 response", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      capturedInit = args[1];
      return jsonResponse({ member: MEMBER }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await addMember(WORKSPACE_ID, {
      email: "  Bo@Example.COM  ",
    });

    expect(result).toEqual({ ok: true, data: { member: MEMBER } });
    expect(capturedInit?.method).toBe("POST");
    expect(capturedInit?.credentials).toBe("same-origin");
    expect(capturedInit?.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      email: "bo@example.com",
    });
  });

  test("rejects a successful non-201 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ member: MEMBER }, 200)),
    );

    const result = await addMember(WORKSPACE_ID, { email: "bo@example.com" });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RESPONSE");
    }
  });

  test("maps field errors, forbidden, not-found, user-not-found and duplicate conflicts", async () => {
    const cases: Array<{
      status: number;
      code: string;
      message: string;
      fieldErrors?: Record<string, string>;
    }> = [
      {
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: { email: "Enter a valid email address." },
      },
      {
        status: 403,
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
      {
        status: 404,
        code: "NOT_FOUND",
        message: "Workspace not found.",
      },
      {
        status: 404,
        code: "USER_NOT_FOUND",
        message: "No registered account found for this email.",
      },
      {
        status: 409,
        code: "ALREADY_MEMBER",
        message: "This user is already a member of this workspace.",
      },
    ];

    for (const item of cases) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          errorResponse(item.status, item.code, item.message, item.fieldErrors),
        ),
      );
      const result = await addMember(WORKSPACE_ID, { email: "bo@example.com" });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(item.code);
        expect(result.error.status).toBe(item.status);
        expect(result.error.message).toBe(item.message);
        if (item.fieldErrors) {
          expect(result.error.fieldErrors).toEqual(item.fieldErrors);
        } else {
          expect(result.error.fieldErrors).toBeUndefined();
        }
      }
    }
  });

  test("surfaces session expiry without treating it as a network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        errorResponse(401, "UNAUTHENTICATED", "Sign in to continue."),
      ),
    );

    const result = await addMember(WORKSPACE_ID, { email: "bo@example.com" });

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
