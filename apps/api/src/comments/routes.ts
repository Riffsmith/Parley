import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  CommentThreadListResponse,
  CommentThreadResponse,
  ThreadReplyResponse,
} from "@parley/shared";
import { DiagramNotFoundError } from "../access/errors.ts";
import { createRequireAuth } from "../auth/guards.ts";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { errorBody } from "../errors.ts";
import { invalidParams, requestUser, uuidParam } from "../http.ts";
import {
  CommentAnchorNotFoundError,
  CommentLimitError,
  CommentNotFoundError,
} from "./errors.ts";
import {
  createCommentThread,
  createThreadReply,
  listCommentThreads,
  resolveCommentThread,
} from "./service.ts";
import {
  validateCreateCommentThreadInput,
  validateThreadReplyInput,
} from "./validation.ts";

function sendCommentError(
  error: unknown,
  reply: FastifyReply,
): FastifyReply | null {
  if (error instanceof DiagramNotFoundError) {
    // Outsiders, nonexistent diagrams and mismatched workspace/diagram pairs
    // all receive the identical non-disclosing response used by every other
    // diagram route.
    return reply.code(404).send(errorBody("NOT_FOUND", "Diagram not found."));
  }
  if (error instanceof CommentNotFoundError) {
    // Unknown thread ids and threads belonging to another diagram are
    // indistinguishable to the caller.
    return reply.code(404).send(errorBody("NOT_FOUND", "Thread not found."));
  }
  if (error instanceof CommentAnchorNotFoundError) {
    return reply.code(400).send(
      errorBody("VALIDATION_ERROR", "Check the highlighted fields.", {
        anchorId: "Anchor the thread to an element in this diagram.",
      }),
    );
  }
  if (error instanceof CommentLimitError) {
    return reply.code(400).send(
      errorBody("VALIDATION_ERROR", "Check the highlighted fields.", {
        form: error.message,
      }),
    );
  }
  return null;
}

export function registerCommentRoutes(
  app: FastifyInstance,
  deps: { config: AppConfig; database: Database },
): void {
  const requireAuth = createRequireAuth(deps.database, deps.config);

  app.get(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/threads",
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
        const threads = await listCommentThreads(
          deps.database,
          workspaceId,
          diagramId,
          user.id,
        );
        const response: CommentThreadListResponse = { threads };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendCommentError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/threads",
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
      const parsed = validateCreateCommentThreadInput(request.body);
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
        const thread = await createCommentThread(
          deps.database,
          {
            workspaceId,
            diagramId,
            authorId: user.id,
          },
          parsed.value,
        );
        const response: CommentThreadResponse = { thread };
        return reply.code(201).send(response);
      } catch (error) {
        const handled = sendCommentError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/threads/:threadId/replies",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const workspaceId = uuidParam(request.params, "workspaceId");
      const diagramId = uuidParam(request.params, "diagramId");
      const threadId = uuidParam(request.params, "threadId");
      const fieldErrors: Record<string, string> = {};
      if (!workspaceId) {
        fieldErrors.workspaceId = "Enter a valid identifier.";
      }
      if (!diagramId) {
        fieldErrors.diagramId = "Enter a valid identifier.";
      }
      if (!threadId) {
        fieldErrors.threadId = "Enter a valid identifier.";
      }
      if (!workspaceId || !diagramId || !threadId) {
        return invalidParams(reply, fieldErrors);
      }
      const parsed = validateThreadReplyInput(request.body);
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
        const replyRecord = await createThreadReply(
          deps.database,
          {
            workspaceId,
            diagramId,
            threadId,
            authorId: user.id,
          },
          parsed.value,
        );
        const response: ThreadReplyResponse = { reply: replyRecord };
        return reply.code(201).send(response);
      } catch (error) {
        const handled = sendCommentError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  // Resolution is terminal and idempotent; the request body is ignored (only
  // the JSON content type is enforced globally). Reopening is not part of the
  // approved contract, so no reopen route exists.
  app.post(
    "/api/workspaces/:workspaceId/diagrams/:diagramId/threads/:threadId/resolve",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const workspaceId = uuidParam(request.params, "workspaceId");
      const diagramId = uuidParam(request.params, "diagramId");
      const threadId = uuidParam(request.params, "threadId");
      const fieldErrors: Record<string, string> = {};
      if (!workspaceId) {
        fieldErrors.workspaceId = "Enter a valid identifier.";
      }
      if (!diagramId) {
        fieldErrors.diagramId = "Enter a valid identifier.";
      }
      if (!threadId) {
        fieldErrors.threadId = "Enter a valid identifier.";
      }
      if (!workspaceId || !diagramId || !threadId) {
        return invalidParams(reply, fieldErrors);
      }
      try {
        const thread = await resolveCommentThread(
          deps.database,
          { workspaceId, diagramId, threadId },
          user.id,
        );
        const response: CommentThreadResponse = { thread };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendCommentError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );
}
