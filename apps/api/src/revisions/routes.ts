import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  DiagramRevisionListResponse,
  DiagramRevisionResponse,
} from "@parley/shared";
import { DiagramNotFoundError } from "../access/errors.ts";
import { createRequireAuth } from "../auth/guards.ts";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { errorBody } from "../errors.ts";
import { invalidParams, requestUser, uuidParam } from "../http.ts";
import { RevisionLimitError, RevisionNotFoundError } from "./errors.ts";
import {
  createDiagramRevision,
  getDiagramRevision,
  listDiagramRevisions,
} from "./service.ts";
import { validateCreateRevisionInput } from "./validation.ts";

function sendRevisionError(
  error: unknown,
  reply: FastifyReply,
): FastifyReply | null {
  if (error instanceof DiagramNotFoundError) {
    // Outsiders, nonexistent diagrams and mismatched workspace/diagram pairs
    // all receive the identical non-disclosing response used by every other
    // diagram route.
    return reply.code(404).send(errorBody("NOT_FOUND", "Diagram not found."));
  }
  if (error instanceof RevisionNotFoundError) {
    // Unknown revision ids and revisions belonging to another diagram are
    // indistinguishable to the caller.
    return reply.code(404).send(errorBody("NOT_FOUND", "Revision not found."));
  }
  if (error instanceof RevisionLimitError) {
    return reply.code(400).send(
      errorBody("VALIDATION_ERROR", "Check the highlighted fields.", {
        form: error.message,
      }),
    );
  }
  return null;
}

/**
 * Named revision routes (S9A). There is deliberately no rename, edit, delete,
 * restore, branch or comparison route in this slice: revisions are immutable
 * captures, and S9B owns any comparison endpoint.
 */
export function registerRevisionRoutes(
  app: FastifyInstance,
  deps: { config: AppConfig; database: Database },
): void {
  const requireAuth = createRequireAuth(deps.database, deps.config);

  app.get(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/revisions",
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
        return invalidParams(reply, fieldErrors);
      }
      try {
        const revisions = await listDiagramRevisions(
          deps.database,
          workspaceId,
          diagramId,
          user.id,
        );
        const response: DiagramRevisionListResponse = { revisions };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendRevisionError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/revisions",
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
        return invalidParams(reply, fieldErrors);
      }
      const parsed = validateCreateRevisionInput(request.body);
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
        const revision = await createDiagramRevision(
          deps.database,
          {
            workspaceId,
            diagramId,
            authorId: user.id,
          },
          parsed.value,
        );
        const response: DiagramRevisionResponse = { revision };
        return reply.code(201).send(response);
      } catch (error) {
        const handled = sendRevisionError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/revisions/:revisionId",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const workspaceId = uuidParam(request.params, "workspaceId");
      const diagramId = uuidParam(request.params, "diagramId");
      const revisionId = uuidParam(request.params, "revisionId");
      const fieldErrors: Record<string, string> = {};
      if (!workspaceId) {
        fieldErrors.workspaceId = "Enter a valid identifier.";
      }
      if (!diagramId) {
        fieldErrors.diagramId = "Enter a valid identifier.";
      }
      if (!revisionId) {
        fieldErrors.revisionId = "Enter a valid identifier.";
      }
      if (!workspaceId || !diagramId || !revisionId) {
        return invalidParams(reply, fieldErrors);
      }
      try {
        const revision = await getDiagramRevision(
          deps.database,
          workspaceId,
          diagramId,
          revisionId,
          user.id,
        );
        const response: DiagramRevisionResponse = { revision };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendRevisionError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );
}
