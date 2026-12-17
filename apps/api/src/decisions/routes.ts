import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  DiagramDecisionListResponse,
  DiagramDecisionResponse,
} from "@parley/shared";
import { DiagramNotFoundError } from "../access/errors.ts";
import { createRequireAuth } from "../auth/guards.ts";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { errorBody } from "../errors.ts";
import { invalidParams, requestUser, uuidParam } from "../http.ts";
import { DecisionLimitError, DecisionRevisionNotFoundError } from "./errors.ts";
import { createDiagramDecision, listDiagramDecisions } from "./service.ts";
import { validateCreateDecisionInput } from "./validation.ts";

function sendDecisionError(
  error: unknown,
  reply: FastifyReply,
): FastifyReply | null {
  if (error instanceof DiagramNotFoundError) {
    // Outsiders, nonexistent diagrams and mismatched workspace/diagram pairs
    // all receive the identical non-disclosing response used by every other
    // diagram route.
    return reply.code(404).send(errorBody("NOT_FOUND", "Diagram not found."));
  }
  if (error instanceof DecisionRevisionNotFoundError) {
    // Unknown revision ids and revisions belonging to another diagram are
    // indistinguishable to the caller, and match the message used for a
    // malformed id in request validation.
    return reply.code(400).send(
      errorBody("VALIDATION_ERROR", "Check the highlighted fields.", {
        revisionId: "Select a revision from this diagram.",
      }),
    );
  }
  if (error instanceof DecisionLimitError) {
    return reply.code(400).send(
      errorBody("VALIDATION_ERROR", "Check the highlighted fields.", {
        form: error.message,
      }),
    );
  }
  return null;
}

/**
 * Decision note routes (S10A). There is deliberately no detail, update or
 * delete route in this slice: S10A is list and create only, and notes carry
 * no revision snapshot document.
 */
export function registerDecisionRoutes(
  app: FastifyInstance,
  deps: { config: AppConfig; database: Database },
): void {
  const requireAuth = createRequireAuth(deps.database, deps.config);

  app.get(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/decisions",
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
        const decisions = await listDiagramDecisions(
          deps.database,
          workspaceId,
          diagramId,
          user.id,
        );
        const response: DiagramDecisionListResponse = { decisions };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendDecisionError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/decisions",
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
      const parsed = validateCreateDecisionInput(request.body);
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
        const decision = await createDiagramDecision(
          deps.database,
          {
            workspaceId,
            diagramId,
            authorId: user.id,
          },
          parsed.value,
        );
        const response: DiagramDecisionResponse = { decision };
        return reply.code(201).send(response);
      } catch (error) {
        const handled = sendDecisionError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );
}
