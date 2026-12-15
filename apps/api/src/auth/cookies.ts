import type { FastifyReply } from "fastify";
import type { AppConfig } from "../config.ts";

// Accepted authentication decision: HttpOnly, host-only, SameSite=Lax cookie
// with Path=/ and Secure when served over HTTPS.
export const SESSION_COOKIE_NAME = "parley_session";

function baseCookieOptions(config: AppConfig) {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.secureCookies,
  };
}

export function setSessionCookie(
  reply: FastifyReply,
  config: AppConfig,
  token: string,
  expiresAt: Date,
): void {
  reply.setCookie(SESSION_COOKIE_NAME, token, {
    ...baseCookieOptions(config),
    expires: expiresAt,
  });
}

export function clearSessionCookie(
  reply: FastifyReply,
  config: AppConfig,
): void {
  reply.clearCookie(SESSION_COOKIE_NAME, baseCookieOptions(config));
}
