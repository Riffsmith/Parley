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
import { DiagramVersionConflictError } from "./errors.ts";
import {
  createDiagram,
  getDiagramForUser,
  listDiagrams,
  saveDiagramDocument,
} from "./service.ts";
import {
  validateDiagramNameInput,
  validateSaveDiagramInput,
} from "./validation.ts";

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
  if (error instanceof DiagramVersionConflictError) {
    return reply
      .code(409)
      .send(
        errorBody(
          "VERSION_CONFLICT",
          "This diagram changed since you loaded it. Reload and try again.",
        ),
      );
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

  // Full-document save with optimistic concurrency. The body carries only
  // { document }; document.version is the last committed version the client
  // loaded and acts as the expected version, never as the next version.
  // Outsiders, missing diagrams and mismatched workspace/diagram pairs all
  // produce the identical 404 above.
  app.put(
    "/api/workspaces/:workspaceId/diagrams/:diagramId",
    // Route-specific transport bound: 4 MiB covers the documented document
    // limits (500 nodes, 1000 edges, 200-character labels) with headroom for
    // JSON overhead, so Fastify never rejects a valid save while the global
    // 1 MiB default stays tight for every other route.
    { preHandler: requireAuth, bodyLimit: 4 * 1024 * 1024 },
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
      const parsed = validateSaveDiagramInput(request.body);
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
        const diagram = await saveDiagramDocument(
          deps.database,
          diagramId,
          user.id,
          workspaceId,
          parsed.value,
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
