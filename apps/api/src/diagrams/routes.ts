import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  AuthUser,
  DiagramListResponse,
  DiagramResponse,
} from "@parley/shared";
import {
  DiagramNotFoundError,
  WorkspaceNotFoundError,
} from "../access/errors.ts";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { errorBody } from "../errors.ts";
import { createRequireAuth } from "../auth/guards.ts";
import { isUuid } from "../workspaces/validation.ts";
import { createDiagram, getDiagramForUser, listDiagrams } from "./service.ts";
import { validateDiagramNameInput } from "./validation.ts";

function requestUser(request: FastifyRequest): AuthUser {
  const user = request.authUser;
  if (!user) {
    throw new Error("Authenticated route reached without an auth user");
  }
  return user;
}

function uuidParam(params: unknown, name: string): string | null {
  if (typeof params !== "object" || params === null) {
    return null;
  }
  const value = (params as Record<string, unknown>)[name];
  return typeof value === "string" && isUuid(value) ? value : null;
}

function invalidParam(reply: FastifyReply, field: string): FastifyReply {
  return reply.code(400).send(
    errorBody("VALIDATION_ERROR", "Check the highlighted fields.", {
      [field]: "Enter a valid identifier.",
    }),
  );
}

function sendDiagramError(
  error: unknown,
  reply: FastifyReply,
): FastifyReply | null {
  if (error instanceof WorkspaceNotFoundError) {
    return reply.code(404).send(errorBody("NOT_FOUND", "Workspace not found."));
  }
  if (error instanceof DiagramNotFoundError) {
    return reply.code(404).send(errorBody("NOT_FOUND", "Diagram not found."));
  }
  return null;
}

export function registerDiagramRoutes(
  app: FastifyInstance,
  deps: { config: AppConfig; database: Database },
): void {
  const requireAuth = createRequireAuth(deps.database, deps.config);

  app.get(
    "/api/workspaces/:id/diagrams",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParam(reply, "id");
      }
      try {
        const diagrams = await listDiagrams(deps.database, id, user.id);
        const response: DiagramListResponse = { diagrams };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendDiagramError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/workspaces/:id/diagrams",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParam(reply, "id");
      }
      const parsed = validateDiagramNameInput(request.body);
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
        const diagram = await createDiagram(
          deps.database,
          id,
          user.id,
          parsed.value,
        );
        const response: DiagramResponse = { diagram };
        return reply.code(201).send(response);
      } catch (error) {
        const handled = sendDiagramError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  // Nested retrieval rejects mismatched workspace/diagram identifiers.
  app.get(
    "/api/workspaces/:workspaceId/diagrams/:diagramId",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const workspaceId = uuidParam(request.params, "workspaceId");
      const diagramId = uuidParam(request.params, "diagramId");
      const fieldErrors: Record<string, string> = {};
      if (!workspaceId) {
        fieldErrors.workspaceId = "Enter a valid identifier.";
      }
      if (!diagramId) {
        fieldErrors.diagramId = "Enter a valid identifier.";
      }
      if (!workspaceId || !diagramId) {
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
      try {
        const diagram = await getDiagramForUser(
          deps.database,
          diagramId,
          user.id,
          workspaceId,
        );
        const response: DiagramResponse = { diagram };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendDiagramError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/diagrams/:id",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParam(reply, "id");
      }
      try {
        const diagram = await getDiagramForUser(deps.database, id, user.id);
        const response: DiagramResponse = { diagram };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendDiagramError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );
}
