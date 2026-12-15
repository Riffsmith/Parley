import { describe, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { hashPassword, verifyPassword } from "../src/auth/password.ts";
import { generateSessionToken, hashSessionToken } from "../src/auth/tokens.ts";
import { validateLogin, validateRegistration } from "../src/auth/validation.ts";
import { createRateLimiter } from "../src/auth/rate-limit.ts";

describe("password hashing", () => {
  test("stores a salted scrypt hash rather than plaintext", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).not.toContain("correct horse battery");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("wrong password", hash)).toBe(false);
  });

  test("uses a unique salt per hash", async () => {
    const first = await hashPassword("same password 123");
    const second = await hashPassword("same password 123");
    expect(first).not.toBe(second);
  });

  test("rejects malformed stored hashes without throwing", async () => {
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
    expect(await verifyPassword("anything", "scrypt$1$2$3$bad")).toBe(false);
    expect(await verifyPassword("anything", "")).toBe(false);
  });
});

describe("session tokens", () => {
  test("generates random tokens and hashes them with SHA-256", () => {
    const first = generateSessionToken();
    const second = generateSessionToken();
    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(40);
    expect(hashSessionToken(first)).not.toBe(first);
    expect(hashSessionToken(first)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(first)).toBe(hashSessionToken(first));
  });
});

describe("registration and login validation", () => {
  test("normalizes email and trims display name", () => {
    const result = validateRegistration({
      email: "  Owner@Example.COM ",
      displayName: "  Ada Lovelace  ",
      password: "long-enough-password",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        email: "owner@example.com",
        displayName: "Ada Lovelace",
        password: "long-enough-password",
      },
    });
  });

  test("reports field errors for invalid registration input", () => {
    const result = validateRegistration({
      email: "not-an-email",
      displayName: "   ",
      password: "short",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.fieldErrors).sort()).toEqual([
        "displayName",
        "email",
        "password",
      ]);
    }
  });

  test("rejects oversized passwords and non-object bodies", () => {
    const tooLong = validateRegistration({
      email: "owner@example.com",
      displayName: "Owner",
      password: "x".repeat(129),
    });
    expect(tooLong.ok).toBe(false);

    const body = validateRegistration(null);
    expect(body.ok).toBe(false);

    const list = validateLogin([]);
    expect(list.ok).toBe(false);
  });

  test("validates login input", () => {
    const valid = validateLogin({
      email: "Owner@Example.com",
      password: "password123",
    });
    expect(valid).toEqual({
      ok: true,
      value: { email: "owner@example.com", password: "password123" },
    });
    const invalid = validateLogin({ email: "bad", password: "" });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.fieldErrors.email).toBeDefined();
      expect(invalid.fieldErrors.password).toBeDefined();
    }
  });
});

describe("environment validation", () => {
  test("accepts a complete configuration", () => {
    const config = loadConfig({
      API_HOST: "127.0.0.1",
      API_PORT: "3001",
      DATABASE_URL: "postgresql://parley:secret@127.0.0.1:5432/parley",
      APP_ORIGIN: "https://parley.example",
    });
    expect(config.secureCookies).toBe(true);
    expect(config.port).toBe(3001);
  });

  test("rejects missing or malformed values", () => {
    expect(() => loadConfig({ APP_ORIGIN: "http://127.0.0.1:5173" })).toThrow(
      /DATABASE_URL/,
    );
    expect(() =>
      loadConfig({
        DATABASE_URL: "postgresql://parley:secret@127.0.0.1:5432/parley",
      }),
    ).toThrow(/APP_ORIGIN/);
    expect(() =>
      loadConfig({
        DATABASE_URL: "mysql://parley:secret@127.0.0.1:3306/parley",
        APP_ORIGIN: "http://127.0.0.1:5173",
      }),
    ).toThrow(/protocol/);
    expect(() =>
      loadConfig({
        DATABASE_URL: "postgresql://parley:secret@127.0.0.1:5432/parley",
        APP_ORIGIN: "http://127.0.0.1:5173/",
      }),
    ).toThrow(/origin/);
    expect(() =>
      loadConfig({
        DATABASE_URL: "postgresql://parley:secret@127.0.0.1:5432/parley",
        APP_ORIGIN: "http://127.0.0.1:5173",
        API_PORT: "nope",
      }),
    ).toThrow(/API_PORT/);
  });
});

describe("rate limiter", () => {
  test("allows up to the limit inside the window", () => {
    const limiter = createRateLimiter({ max: 2, windowMs: 60_000 });
    expect(limiter.check("a")).toBe(true);
    expect(limiter.check("a")).toBe(true);
    expect(limiter.check("a")).toBe(false);
    expect(limiter.check("b")).toBe(true);
  });
});
