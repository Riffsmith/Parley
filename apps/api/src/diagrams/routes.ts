import type { FastifyInstance, FastifyReply } from "fastify";
import type { DiagramListResponse, DiagramResponse } from "@parley/shared";
import {
  DiagramNotFoundError,
  ForbiddenWorkspaceActionError,
  WorkspaceNotFoundError,
} from "../access/errors.ts";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { errorBody } from "../errors.ts";
import { createRequireAuth } from "../auth/guards.ts";
import { invalidParams, requestUser, uuidParam } from "../http.ts";
import { DiagramVersionConflictError } from "./errors.ts";
import {
  createDiagram,
  deleteDiagram,
  getDiagramForUser,
  listDiagrams,
  renameDiagram,
  saveDiagramDocument,
} from "./service.ts";
import type { DiagramRoomHub } from "../realtime/rooms.ts";
import {
  validateDiagramNameInput,
  validateSaveDiagramInput,
} from "./validation.ts";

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
  if (error instanceof ForbiddenWorkspaceActionError) {
    return reply
      .code(403)
      .send(
        errorBody(
          "FORBIDDEN",
          "Only the workspace owner can perform this action.",
        ),
      );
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
  deps: {
    config: AppConfig;
    database: Database;
    realtimeHub: DiagramRoomHub;
  },
): void {
  const requireAuth = createRequireAuth(deps.database, deps.config);

  app.get(
    "/api/workspaces/:id/diagrams",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParams(reply, { id: "Enter a valid identifier." });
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
        return invalidParams(reply, { id: "Enter a valid identifier." });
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

  app.patch(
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
        const diagram = await renameDiagram(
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

  // Permanently delete a diagram and its dependent records. The HTTP delete
  // runs in the same per-diagram realtime queue as socket operations, so a
  // racing edit either commits before this transaction or is rejected once the
  // row is gone. The live room is evicted only after the delete commits.
  app.delete(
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
        await deps.realtimeHub.run(diagramId, async () => {
          await deleteDiagram(deps.database, diagramId, user.id, workspaceId);
          deps.realtimeHub.evictDiagram(diagramId);
        });
        return reply.code(204).send();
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
        return invalidParams(reply, { id: "Enter a valid identifier." });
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
