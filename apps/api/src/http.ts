import type { AuthUser } from "@parley/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { errorBody } from "./errors.ts";
import { isUuid } from "./workspaces/validation.ts";

// Small helpers shared by every route module: the authenticated user is
// guaranteed by the requireAuth preHandler, and route identifiers are UUID
// strings validated before any service call.

export function requestUser(request: FastifyRequest): AuthUser {
  const user = request.authUser;
  if (!user) {
    throw new Error("Authenticated route reached without an auth user");
  }
  return user;
}

export function uuidParam(params: unknown, name: string): string | null {
  if (typeof params !== "object" || params === null) {
    return null;
  }
  const value = (params as Record<string, unknown>)[name];
  return typeof value === "string" && isUuid(value) ? value : null;
}

export function invalidParams(
  reply: FastifyReply,
  fieldErrors: Record<string, string>,
): FastifyReply {
  return reply
    .code(400)
    .send(
      errorBody(
        "VALIDATION_ERROR",
        "Check the highlighted fields.",
        fieldErrors,
      ),
    );
}
