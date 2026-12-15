import type { FastifyReply, FastifyRequest } from "fastify";
import type { AuthUser } from "@parley/shared";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { errorBody } from "../errors.ts";
import { SESSION_COOKIE_NAME, clearSessionCookie } from "./cookies.ts";
import { findSessionUser } from "./service.ts";

declare module "fastify" {
  interface FastifyRequest {
    authUser: AuthUser | null;
  }
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF/origin protection for unsafe browser requests. Requires the exact
 * configured APP_ORIGIN and a JSON content type. The Vite development proxy
 * forwards the browser's Origin header unchanged, so legitimate same-origin
 * requests through the proxy pass this check.
 */
export function createOriginGuard(config: AppConfig) {
  return async function originGuard(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    if (
      !request.url.startsWith("/api/") ||
      !UNSAFE_METHODS.has(request.method)
    ) {
      return;
    }
    if (request.headers.origin !== config.appOrigin) {
      await reply
        .code(403)
        .send(
          errorBody("FORBIDDEN_ORIGIN", "Request origin is not permitted."),
        );
      return;
    }
    const contentType = request.headers["content-type"];
    if (
      typeof contentType !== "string" ||
      !contentType.toLowerCase().startsWith("application/json")
    ) {
      await reply
        .code(400)
        .send(
          errorBody(
            "INVALID_CONTENT_TYPE",
            "Requests must use application/json.",
          ),
        );
      return;
    }
  };
}

/**
 * Reusable authentication guard for protected routes. Attaches the
 * authenticated user to request.authUser and rejects missing, invalid or
 * expired sessions with 401. Resource authorization happens in route services.
 */
export function createRequireAuth(database: Database, config: AppConfig) {
  return async function requireAuth(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const token = request.cookies[SESSION_COOKIE_NAME];
    if (!token) {
      await reply
        .code(401)
        .send(errorBody("UNAUTHENTICATED", "Sign in to continue."));
      return;
    }
    const user = await findSessionUser(database, token);
    if (!user) {
      clearSessionCookie(reply, config);
      await reply
        .code(401)
        .send(errorBody("UNAUTHENTICATED", "Sign in to continue."));
      return;
    }
    request.authUser = user;
  };
}
