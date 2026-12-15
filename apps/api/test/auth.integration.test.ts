import { createHash } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import { createApp } from "../src/app.ts";
import { createRequireAuth } from "../src/auth/guards.ts";
import { verifyPassword } from "../src/auth/password.ts";
import { SESSION_COOKIE_NAME } from "../src/auth/cookies.ts";
import type { DatabaseHandle } from "../src/db/client.ts";
import {
  TEST_ORIGIN,
  clearTestData,
  createTestDatabase,
  testConfig,
} from "./test-database.ts";

const PASSWORD = "correct-horse-battery";
const EMAIL = "owner@example.com";

let database: DatabaseHandle & { url: string };
let app: FastifyInstance;

beforeAll(async () => {
  database = await createTestDatabase();
  app = createApp({ config: testConfig(database.url), database: database.db });
  // Test-only protected route to prove the reusable guard works for future routes.
  app.get(
    "/api/test/protected",
    { preHandler: createRequireAuth(database.db, testConfig(database.url)) },
    async (request) => ({ user: request.authUser }),
  );
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await database.close();
});

beforeEach(async () => {
  await clearTestData(database);
});

function headers(cookie?: string): Record<string, string> {
  const base: Record<string, string> = {
    origin: TEST_ORIGIN,
    "content-type": "application/json",
  };
  if (cookie) {
    base.cookie = cookie;
  }
  return base;
}

function readSessionCookie(
  response: LightMyRequestResponse,
): string | undefined {
  const cookies = response.cookies;
  const match = cookies.find((cookie) => cookie.name === SESSION_COOKIE_NAME);
  if (!match) {
    return undefined;
  }
  return match.value;
}

function sessionHeader(response: LightMyRequestResponse): string {
  const header = response.headers["set-cookie"];
  const raw = Array.isArray(header) ? header.join("\n") : (header ?? "");
  return raw;
}

async function register(
  target: FastifyInstance,
  values: { email?: string; displayName?: string; password?: string } = {},
): Promise<LightMyRequestResponse> {
  return target.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: headers(),
    payload: {
      email: values.email ?? EMAIL,
      displayName: values.displayName ?? "Ada Lovelace",
      password: values.password ?? PASSWORD,
    },
  });
}

describe("registration", () => {
  test("registers a user, hashes the password, stores a hashed session token and sets a safe cookie", async () => {
    const response = await register(app);
    expect(response.statusCode).toBe(201);
    const body = response.json() as { user: Record<string, unknown> };
    expect(body.user).toMatchObject({
      email: EMAIL,
      displayName: "Ada Lovelace",
    });
    expect(typeof body.user.id).toBe("string");
    expect(typeof body.user.createdAt).toBe("string");
    expect(body.user).not.toHaveProperty("password");
    expect(body.user).not.toHaveProperty("passwordHash");
    expect(response.body).not.toContain(PASSWORD);

    const cookie = readSessionCookie(response);
    expect(cookie).toBeTruthy();
    const header = sessionHeader(response);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/");
    expect(header).not.toContain("Secure");

    const userRows = await database.pool.query<{
      email: string;
      password_hash: string;
    }>("SELECT email, password_hash FROM users");
    expect(userRows.rowCount).toBe(1);
    const stored = userRows.rows[0];
    expect(stored?.email).toBe(EMAIL);
    expect(stored?.password_hash).not.toBe(PASSWORD);
    expect(stored?.password_hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword(PASSWORD, stored?.password_hash ?? "")).toBe(
      true,
    );

    const sessionRows = await database.pool.query<{ token_hash: string }>(
      "SELECT token_hash FROM sessions",
    );
    expect(sessionRows.rowCount).toBe(1);
    const storedHash = sessionRows.rows[0]?.token_hash ?? "";
    expect(storedHash).not.toBe(cookie);
    expect(storedHash).toBe(
      createHash("sha256")
        .update(cookie ?? "", "utf8")
        .digest("hex"),
    );
  });

  test("normalizes email addresses and rejects duplicate registrations", async () => {
    const first = await register(app, { email: "  Owner@Example.com " });
    expect(first.statusCode).toBe(201);

    const duplicate = await register(app, { email: "owner@example.com" });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: { code: "EMAIL_IN_USE" } });

    const userCount = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM users",
    );
    expect(userCount.rows[0]?.count).toBe("1");
  });

  test("handles concurrent duplicate registrations safely", async () => {
    const responses = await Promise.all([
      register(app, { email: "race@example.com" }),
      register(app, { email: "RACE@example.com " }),
    ]);
    const statuses = responses.map((response) => response.statusCode).sort();
    expect(statuses).toEqual([201, 409]);

    const userCount = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM users WHERE email = $1",
      ["race@example.com"],
    );
    expect(userCount.rows[0]?.count).toBe("1");
  });

  test("rejects invalid registration input and creates no user", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: headers(),
      payload: { email: "bad", displayName: "", password: "short" },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json() as {
      error: { code: string; fieldErrors: Record<string, string> };
    };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.fieldErrors).toMatchObject({
      email: expect.any(String),
      displayName: expect.any(String),
      password: expect.any(String),
    });

    const userCount = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM users",
    );
    expect(userCount.rows[0]?.count).toBe("0");
  });

  test("database constraints reject duplicate normalized emails and unnormalized inserts", async () => {
    await register(app);
    await expect(
      database.pool.query(
        "INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3)",
        [EMAIL, "Duplicate", "hash"],
      ),
    ).rejects.toMatchObject({ code: "23505" });

    await expect(
      database.pool.query(
        "INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3)",
        ["Mixed@Example.com", "Mixed", "hash"],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});

describe("login", () => {
  test("logs in with valid credentials and creates a fresh session token", async () => {
    const registration = await register(app);
    const firstCookie = readSessionCookie(registration);

    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: headers(),
      payload: { email: " OWNER@example.com ", password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    expect((login.json() as { user: { email: string } }).user.email).toBe(
      EMAIL,
    );
    expect(login.body).not.toContain(PASSWORD);
    const secondCookie = readSessionCookie(login);
    expect(secondCookie).toBeTruthy();
    expect(secondCookie).not.toBe(firstCookie);
  });

  test("rejects an incorrect password with the same generic error as an unknown email", async () => {
    await register(app);
    const wrongPassword = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: headers(),
      payload: { email: EMAIL, password: "wrong-password-123" },
    });
    const unknownEmail = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: headers(),
      payload: { email: "nobody@example.com", password: PASSWORD },
    });
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(unknownEmail.json());
    expect(wrongPassword.json()).toEqual({
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password.",
      },
    });
    expect(readSessionCookie(wrongPassword)).toBeUndefined();
  });

  test("rejects invalid login input with field errors", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: headers(),
      payload: { email: "bad", password: "" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });

  test("rate limits repeated login attempts", async () => {
    const limitedApp = createApp({
      config: testConfig(database.url),
      database: database.db,
    });
    await limitedApp.ready();
    let lastStatus = 0;
    let lastBody: unknown;
    try {
      for (let attempt = 0; attempt < 21; attempt += 1) {
        const response = await limitedApp.inject({
          method: "POST",
          url: "/api/auth/login",
          headers: headers(),
          payload: { email: "nobody@example.com", password: "password123" },
        });
        lastStatus = response.statusCode;
        lastBody = response.json();
      }
    } finally {
      await limitedApp.close();
    }
    expect(lastStatus).toBe(429);
    expect(lastBody).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Too many attempts. Please wait and try again.",
      },
    });
  });
});

describe("session lookup and protected access", () => {
  test("returns the current user for an authenticated session and rejects unauthenticated requests", async () => {
    const registration = await register(app);
    const cookie = readSessionCookie(registration);
    expect(cookie).toBeTruthy();

    const session = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    expect(session.statusCode).toBe(200);
    const body = session.json() as {
      user: { email: string; displayName: string };
    };
    expect(body.user.email).toBe(EMAIL);
    expect(body.user.displayName).toBe("Ada Lovelace");

    const unauthenticated = await app.inject({
      method: "GET",
      url: "/api/auth/session",
    });
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });

    const invalid = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { cookie: `${SESSION_COOKIE_NAME}=not-a-real-token` },
    });
    expect(invalid.statusCode).toBe(401);
  });

  test("rejects and removes expired sessions", async () => {
    const registration = await register(app);
    const cookie = readSessionCookie(registration) ?? "";
    const tokenHash = createHash("sha256").update(cookie, "utf8").digest("hex");
    await database.pool.query(
      "UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE token_hash = $1",
      [tokenHash],
    );

    const session = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    expect(session.statusCode).toBe(401);

    const remaining = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sessions",
    );
    expect(remaining.rows[0]?.count).toBe("0");
  });

  test("protected routes require authentication and expose the authenticated user", async () => {
    const registration = await register(app);
    const cookie = readSessionCookie(registration);

    const anonymous = await app.inject({
      method: "GET",
      url: "/api/test/protected",
    });
    expect(anonymous.statusCode).toBe(401);

    const authenticated = await app.inject({
      method: "GET",
      url: "/api/test/protected",
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    expect(authenticated.statusCode).toBe(200);
    expect(authenticated.json()).toMatchObject({
      user: { email: EMAIL, displayName: "Ada Lovelace" },
    });
  });

  test("health remains public and requires no origin header", async () => {
    const response = await app.inject({ method: "GET", url: "/api/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });
});

describe("logout", () => {
  test("invalidates the session server-side and rejects cookie replay", async () => {
    const registration = await register(app);
    const cookie = readSessionCookie(registration) ?? "";

    const logout = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: headers(`${SESSION_COOKIE_NAME}=${cookie}`),
      payload: {},
    });
    expect(logout.statusCode).toBe(204);
    expect(sessionHeader(logout)).toContain("parley_session=");

    const replay = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    expect(replay.statusCode).toBe(401);

    const protectedReplay = await app.inject({
      method: "GET",
      url: "/api/test/protected",
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    expect(protectedReplay.statusCode).toBe(401);

    const sessionRows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sessions",
    );
    expect(sessionRows.rows[0]?.count).toBe("0");
  });

  test("is idempotent without a session cookie", async () => {
    const logout = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: headers(),
      payload: {},
    });
    expect(logout.statusCode).toBe(204);
  });
});

describe("origin, CSRF and content-type protection", () => {
  test("rejects unsafe requests with missing or mismatched origin", async () => {
    const missing = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { "content-type": "application/json" },
      payload: { email: EMAIL, password: PASSWORD },
    });
    expect(missing.statusCode).toBe(403);
    expect(missing.json()).toMatchObject({
      error: { code: "FORBIDDEN_ORIGIN" },
    });

    const wrong = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: EMAIL, password: PASSWORD },
    });
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json()).toMatchObject({ error: { code: "FORBIDDEN_ORIGIN" } });
  });

  test("rejects non-JSON unsafe requests even with the correct origin", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { origin: TEST_ORIGIN, "content-type": "text/plain" },
      payload: "email=x",
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: "INVALID_CONTENT_TYPE" },
    });
  });

  test("rejects malformed JSON bodies with a sanitized error", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { origin: TEST_ORIGIN, "content-type": "application/json" },
      payload: "{not-json",
    });
    expect(response.statusCode).toBe(400);
    const body = response.json() as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("INVALID_REQUEST");
    expect(response.body).not.toMatch(/stack|syntax|postgres/i);
  });

  test("marks cookies Secure when configured for HTTPS", async () => {
    const httpsConfig = testConfig(database.url, {
      appOrigin: "https://parley.example",
      secureCookies: true,
    });
    const httpsApp = createApp({ config: httpsConfig, database: database.db });
    try {
      const response = await httpsApp.inject({
        method: "POST",
        url: "/api/auth/register",
        headers: {
          origin: "https://parley.example",
          "content-type": "application/json",
        },
        payload: {
          email: "secure@example.com",
          displayName: "Secure User",
          password: PASSWORD,
        },
      });
      expect(response.statusCode).toBe(201);
      expect(sessionHeader(response)).toContain("Secure");
    } finally {
      await httpsApp.close();
    }
  });
});
