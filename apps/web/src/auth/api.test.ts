import { afterEach, describe, expect, test, vi } from "vitest";
import {
  fetchSession,
  loginRequest,
  logoutRequest,
  registerRequest,
} from "./api.ts";

const USER = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "owner@example.com",
  displayName: "Owner",
  createdAt: "2026-12-16T10:00:00.000Z",
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("authentication API compatibility", () => {
  test("keeps session lookup successful for a valid 200 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ user: USER }, 200)),
    );

    const result = await fetchSession();

    expect(result).toEqual({ ok: true, data: { user: USER } });
  });

  test("keeps invalid login credentials as a normal 401 result", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: "INVALID_CREDENTIALS",
              message: "Email or password is incorrect.",
            },
          },
          401,
        ),
      ),
    );

    const result = await loginRequest({
      email: "owner@example.com",
      password: "wrong-password",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        status: 401,
        code: "INVALID_CREDENTIALS",
        message: "Email or password is incorrect.",
      },
    });
  });

  test("retains the registration 201 and logout 204 contracts", async () => {
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      const path = String(args[0]);
      return path === "/api/auth/register"
        ? jsonResponse({ user: USER }, 201)
        : new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const registration = await registerRequest({
      email: USER.email,
      displayName: USER.displayName,
      password: "password123",
    });
    const logout = await logoutRequest();

    expect(registration).toEqual({ ok: true, data: { user: USER } });
    expect(logout).toEqual({ ok: true, data: undefined });
  });
});
