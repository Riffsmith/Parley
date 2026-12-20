import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  AddWorkspaceMemberResponse,
  AuthUser,
  WorkspaceListResponse,
  WorkspaceMembersResponse,
  WorkspaceResponse,
} from "@parley/shared";
import {
  ForbiddenWorkspaceActionError,
  WorkspaceNotFoundError,
} from "../access/errors.ts";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { errorBody } from "../errors.ts";
import { createRequireAuth } from "../auth/guards.ts";
import type { DiagramRoomHub } from "../realtime/rooms.ts";
import {
  AlreadyMemberError,
  CannotRemoveWorkspaceOwnerError,
  UnknownMemberUserError,
  WorkspaceMemberNotFoundError,
  addWorkspaceMember,
  createWorkspace,
  deleteWorkspace,
  getWorkspaceForUser,
  listWorkspaceMembers,
  listWorkspacesForUser,
  removeWorkspaceMember,
  renameWorkspace,
} from "./service.ts";
import {
  isUuid,
  validateMemberEmailInput,
  validateWorkspaceNameInput,
} from "./validation.ts";

function requestUser(request: FastifyRequest): AuthUser {
  const user = request.authUser;
  if (!user) {
    // Unreachable after createRequireAuth has run as the preHandler.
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

function sendWorkspaceError(
  error: unknown,
  reply: FastifyReply,
): FastifyReply | null {
  if (error instanceof WorkspaceNotFoundError) {
    return reply.code(404).send(errorBody("NOT_FOUND", "Workspace not found."));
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
  if (error instanceof UnknownMemberUserError) {
    return reply
      .code(404)
      .send(
        errorBody(
          "USER_NOT_FOUND",
          "No registered account found for this email.",
        ),
      );
  }
  if (error instanceof AlreadyMemberError) {
    return reply
      .code(409)
      .send(
        errorBody(
          "ALREADY_MEMBER",
          "This user is already a member of this workspace.",
        ),
      );
  }
  if (error instanceof CannotRemoveWorkspaceOwnerError) {
    return reply
      .code(403)
      .send(errorBody("FORBIDDEN", "The workspace owner cannot be removed."));
  }
  if (error instanceof WorkspaceMemberNotFoundError) {
    return reply.code(404).send(errorBody("NOT_FOUND", "Member not found."));
  }
  return null;
}

export function registerWorkspaceRoutes(
  app: FastifyInstance,
  deps: { config: AppConfig; database: Database; realtimeHub: DiagramRoomHub },
): void {
  const requireAuth = createRequireAuth(deps.database, deps.config);

  app.get(
    "/api/workspaces",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const workspaces = await listWorkspacesForUser(deps.database, user.id);
      const response: WorkspaceListResponse = { workspaces };
      return reply.code(200).send(response);
    },
  );

  app.post(
    "/api/workspaces",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const parsed = validateWorkspaceNameInput(request.body);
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
      const workspace = await createWorkspace(
        deps.database,
        user.id,
        parsed.value,
      );
      const response: WorkspaceResponse = { workspace };
      return reply.code(201).send(response);
    },
  );

  app.get(
    "/api/workspaces/:id",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParam(reply, "id");
      }
      try {
        const workspace = await getWorkspaceForUser(deps.database, id, user.id);
        const response: WorkspaceResponse = { workspace };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendWorkspaceError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.patch(
    "/api/workspaces/:id",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParam(reply, "id");
      }
      const parsed = validateWorkspaceNameInput(request.body);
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
        const workspace = await renameWorkspace(
          deps.database,
          id,
          user.id,
          parsed.value,
        );
        const response: WorkspaceResponse = { workspace };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendWorkspaceError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  // Permanently delete a workspace and everything inside it. The transaction
  // cascades memberships, diagrams and their dependent records; only after it
  // commits are the deleted diagrams' live rooms evicted. Eviction runs
  // through each diagram's serial realtime queue so a client joining during
  // deletion either joins before eviction (and is evicted) or joins after the
  // rows are gone (and is refused with NOT_FOUND).
  app.delete(
    "/api/workspaces/:id",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParam(reply, "id");
      }
      try {
        const diagramIds = await deleteWorkspace(deps.database, id, user.id);
        await Promise.all(
          diagramIds.map((diagramId) =>
            deps.realtimeHub.run(diagramId, async () => {
              deps.realtimeHub.evictDiagram(
                diagramId,
                "Workspace no longer available.",
              );
            }),
          ),
        );
        return reply.code(204).send();
      } catch (error) {
        const handled = sendWorkspaceError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/workspaces/:id/members",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParam(reply, "id");
      }
      try {
        const members = await listWorkspaceMembers(deps.database, id, user.id);
        const response: WorkspaceMembersResponse = { members };
        return reply.code(200).send(response);
      } catch (error) {
        const handled = sendWorkspaceError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  // Owner-only removal of one regular member's membership. Only the
  // membership row is deleted; contributions keep their attribution. After
  // the transaction commits, the removed member's sockets are disconnected in
  // each workspace diagram room through that room's serial queue. A failed
  // transaction throws before any eviction runs.
  app.delete(
    "/api/workspaces/:id/members/:userId",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      const targetUserId = uuidParam(request.params, "userId");
      const fieldErrors: Record<string, string> = {};
      if (!id) {
        fieldErrors.id = "Enter a valid identifier.";
      }
      if (!targetUserId) {
        fieldErrors.userId = "Enter a valid identifier.";
      }
      if (!id || !targetUserId) {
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
        const diagramIds = await removeWorkspaceMember(
          deps.database,
          id,
          user.id,
          targetUserId,
        );
        await Promise.all(
          diagramIds.map((diagramId) =>
            deps.realtimeHub.run(diagramId, async () => {
              deps.realtimeHub.revokeWorkspaceMember(
                diagramId,
                id,
                targetUserId,
                "Your access to this workspace was removed.",
              );
            }),
          ),
        );
        return reply.code(204).send();
      } catch (error) {
        const handled = sendWorkspaceError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/workspaces/:id/members",
    { preHandler: requireAuth },
    async (request, reply): Promise<FastifyReply> => {
      const user = requestUser(request);
      const id = uuidParam(request.params, "id");
      if (!id) {
        return invalidParam(reply, "id");
      }
      const parsed = validateMemberEmailInput(request.body);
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
        const member = await addWorkspaceMember(
          deps.database,
          id,
          user.id,
          parsed.value,
        );
        const response: AddWorkspaceMemberResponse = { member };
        return reply.code(201).send(response);
      } catch (error) {
        const handled = sendWorkspaceError(error, reply);
        if (handled) {
          return handled;
        }
        throw error;
      }
    },
  );
}
