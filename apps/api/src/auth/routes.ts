import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { errorBody } from "../errors.ts";
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  setSessionCookie,
} from "./cookies.ts";
import { createRequireAuth } from "./guards.ts";
import { createRateLimiter } from "./rate-limit.ts";
import {
  DuplicateEmailError,
  createSession,
  deleteSessionByToken,
  registerUser,
  verifyCredentials,
} from "./service.ts";
import { validateLogin, validateRegistration } from "./validation.ts";

// Per-IP, per-endpoint limit for credential endpoints.
const AUTH_RATE_LIMIT = { max: 20, windowMs: 60_000 };

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: { config: AppConfig; database: Database },
): void {
  const { config, database } = deps;
  const limiter = createRateLimiter(AUTH_RATE_LIMIT);
  const requireAuth = createRequireAuth(database, config);

  function isRateLimited(
    endpoint: string,
    request: FastifyRequest,
    reply: FastifyReply,
  ): boolean {
    if (limiter.check(`${endpoint}:${request.ip}`)) {
      return false;
    }
    void reply
      .code(429)
      .header("Retry-After", "60")
      .send(
        errorBody(
          "RATE_LIMITED",
          "Too many attempts. Please wait and try again.",
        ),
      );
    return true;
  }

  async function replaceExistingSession(
    request: FastifyRequest,
    reply: FastifyReply,
    userId: string,
  ): Promise<void> {
    const existingToken = request.cookies[SESSION_COOKIE_NAME];
    if (existingToken) {
      await deleteSessionByToken(database, existingToken);
    }
    const session = await createSession(database, userId);
    setSessionCookie(reply, config, session.token, session.expiresAt);
  }

  app.post("/api/auth/register", async (request, reply) => {
    if (isRateLimited("register", request, reply)) {
      return;
    }
    const parsed = validateRegistration(request.body);
    if (!parsed.ok) {
      return reply
        .code(400)
        .send(
          errorBody(
            "VALIDATION_ERROR",
            "Check the highlighted fields.",
            parsed.fieldErrors,
          ),
        );
    }
    try {
      const user = await registerUser(database, parsed.value);
      await replaceExistingSession(request, reply, user.id);
      return reply.code(201).send({ user });
    } catch (error) {
      if (error instanceof DuplicateEmailError) {
        return reply
          .code(409)
          .send(
            errorBody(
              "EMAIL_IN_USE",
              "An account with this email already exists.",
            ),
          );
      }
      throw error;
    }
  });

  app.post("/api/auth/login", async (request, reply) => {
    if (isRateLimited("login", request, reply)) {
      return;
    }
    const parsed = validateLogin(request.body);
    if (!parsed.ok) {
      return reply
        .code(400)
        .send(
          errorBody(
            "VALIDATION_ERROR",
            "Check the highlighted fields.",
            parsed.fieldErrors,
          ),
        );
    }
    const user = await verifyCredentials(database, parsed.value);
    if (!user) {
      return reply
        .code(401)
        .send(errorBody("INVALID_CREDENTIALS", "Invalid email or password."));
    }
    await replaceExistingSession(request, reply, user.id);
    return reply.code(200).send({ user });
  });

  app.get("/api/auth/session", { preHandler: requireAuth }, async (request) => {
    return { user: request.authUser };
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE_NAME];
    if (token) {
      await deleteSessionByToken(database, token);
    }
    clearSessionCookie(reply, config);
    return reply.code(204).send();
  });
}
