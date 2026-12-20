import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  AuthUser,
  DiagramDetail,
  RealtimePresenceMessage,
  RealtimeErrorCode,
  RealtimeServerMessage,
} from "@parley/shared";
import type { WebSocket } from "ws";
import { DiagramNotFoundError } from "../access/errors.ts";
import { SESSION_COOKIE_NAME } from "../auth/cookies.ts";
import { findSessionUser } from "../auth/service.ts";
import type { AppConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import {
  DiagramOperationConflictError,
  InvalidDiagramMutationError,
} from "../diagrams/errors.ts";
import {
  applyDiagramOperation,
  getDiagramForUser,
} from "../diagrams/service.ts";
import { errorBody } from "../errors.ts";
import { REALTIME_SESSION_CLOSE_CODE, parseClientMessage } from "./protocol.ts";
import type { DiagramRoomHub, RoomMember } from "./rooms.ts";

declare module "fastify" {
  interface FastifyRequest {
    wsSession?: { token: string; user: AuthUser };
  }
}

const HEARTBEAT_INTERVAL_MS = 15_000;
const MIN_PRESENCE_INTERVAL_MS = 40;

const WEBSOCKET_CONNECTING = 0;
const WEBSOCKET_OPEN = 1;

type JoinedRoom = {
  workspaceId: string;
  diagramId: string;
};

type ConnectionState = {
  member: RoomMember;
  joined: JoinedRoom | null;
  closed: boolean;
  messageChain: Promise<void>;
};

function readSessionToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) {
    return null;
  }
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    if (trimmed.slice(0, separator) !== SESSION_COOKIE_NAME) {
      continue;
    }
    const raw = trimmed.slice(separator + 1);
    if (raw.length === 0) {
      return null;
    }
    try {
      return decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  return null;
}

function rawDataToString(data: unknown): string {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data as Buffer[]).toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  return String(data);
}

function sendError(
  state: ConnectionState,
  opId: string | null,
  code: RealtimeErrorCode,
  message: string,
): void {
  state.member.send({ type: "error", opId, error: { code, message } });
}

function leaveCurrentRoom(state: ConnectionState, hub: DiagramRoomHub): void {
  if (state.joined) {
    hub.leave(state.joined.diagramId, state.member);
    state.joined = null;
  }
}

function closeForSession(
  state: ConnectionState,
  hub: DiagramRoomHub,
  opId: string | null,
): void {
  sendError(state, opId, "UNAUTHENTICATED", "Sign in to continue.");
  leaveCurrentRoom(state, hub);
  state.closed = true;
  state.member.close(REALTIME_SESSION_CLOSE_CODE, "Session expired");
}

export function registerRealtimeRoutes(
  app: FastifyInstance,
  deps: { config: AppConfig; database: Database; hub: DiagramRoomHub },
): void {
  const { config, database, hub } = deps;

  app.get(
    "/ws",
    {
      websocket: true,
      // Origin and session checks run before the HTTP upgrade. A rejected
      // upgrade returns the same sanitized envelope as the HTTP API and never
      // exposes a diagram or opens a socket.
      preValidation: async (
        request: FastifyRequest,
        reply: FastifyReply,
      ): Promise<void> => {
        if (request.headers.origin !== config.appOrigin) {
          await reply
            .code(403)
            .send(
              errorBody("FORBIDDEN_ORIGIN", "Request origin is not permitted."),
            );
          return;
        }
        const token = readSessionToken(request.headers.cookie);
        if (!token) {
          await reply
            .code(401)
            .send(errorBody("UNAUTHENTICATED", "Sign in to continue."));
          return;
        }
        const user = await findSessionUser(database, token);
        if (!user) {
          await reply
            .code(401)
            .send(errorBody("UNAUTHENTICATED", "Sign in to continue."));
          return;
        }
        request.wsSession = { token, user };
      },
    },
    (socket: WebSocket, request: FastifyRequest): void => {
      const auth = request.wsSession;
      if (!auth) {
        socket.close(1011, "Authentication unavailable");
        return;
      }

      const member: RoomMember = {
        send(message: RealtimeServerMessage): void {
          if (socket.readyState !== WEBSOCKET_OPEN) {
            return;
          }
          try {
            socket.send(JSON.stringify(message));
          } catch {
            // The close/error handler removes the member from its room.
          }
        },
        close(code: number, reason: string): void {
          if (
            socket.readyState === WEBSOCKET_OPEN ||
            socket.readyState === WEBSOCKET_CONNECTING
          ) {
            try {
              socket.close(code, reason);
            } catch {
              socket.terminate();
            }
          }
        },
      };

      const state: ConnectionState = {
        member,
        joined: null,
        closed: false,
        messageChain: Promise.resolve(),
      };

      let receivedPong = true;
      let checkingAccess = false;
      let lastPresenceAt = -Infinity;
      let queuedPresence: { message: RealtimePresenceMessage } | null = null;
      socket.on("pong", () => {
        receivedPong = true;
      });

      const cleanup = (): void => {
        clearInterval(heartbeat);
        if (!state.closed) {
          state.closed = true;
          leaveCurrentRoom(state, hub);
        }
        hub.unregister(member);
      };

      const checkJoinedAccess = async (
        joined: JoinedRoom,
      ): Promise<DiagramDetail | null> => {
        const user = await findSessionUser(database, auth.token);
        if (state.closed || state.joined !== joined) {
          return null;
        }
        if (!user) {
          closeForSession(state, hub, null);
          return null;
        }
        try {
          return await getDiagramForUser(
            database,
            joined.diagramId,
            user.id,
            joined.workspaceId,
          );
        } catch (error) {
          if (!(error instanceof DiagramNotFoundError)) {
            throw error;
          }
          if (!state.closed && state.joined === joined) {
            leaveCurrentRoom(state, hub);
            sendError(state, null, "NOT_FOUND", "Diagram not found.");
          }
          return null;
        }
      };

      const heartbeat = setInterval(() => {
        if (state.closed || socket.readyState !== WEBSOCKET_OPEN) {
          clearInterval(heartbeat);
          return;
        }
        if (!receivedPong) {
          cleanup();
          socket.terminate();
          return;
        }
        receivedPong = false;
        socket.ping();
        const joined = state.joined;
        if (joined && !checkingAccess) {
          checkingAccess = true;
          void checkJoinedAccess(joined)
            .catch(() => {
              if (state.joined === joined) {
                cleanup();
                member.close(1011, "Access check unavailable");
              }
            })
            .finally(() => {
              checkingAccess = false;
            });
        }
      }, HEARTBEAT_INTERVAL_MS);
      heartbeat.unref();

      socket.on("close", cleanup);
      socket.on("error", cleanup);

      const handleJoin = async (
        workspaceId: string,
        diagramId: string,
      ): Promise<void> => {
        try {
          await hub.run(diagramId, async () => {
            if (state.closed) {
              return;
            }
            // Recheck the live session at execution time. Possession of an
            // open socket never bypasses expiry or logout.
            const user = await findSessionUser(database, auth.token);
            if (!user) {
              closeForSession(state, hub, null);
              return;
            }
            let diagram: DiagramDetail;
            try {
              diagram = await getDiagramForUser(
                database,
                diagramId,
                user.id,
                workspaceId,
              );
            } catch (error) {
              if (error instanceof DiagramNotFoundError) {
                sendError(state, null, "NOT_FOUND", "Diagram not found.");
                return;
              }
              throw error;
            }
            if (state.closed) {
              return;
            }
            // A new join replaces the previous room only after the new pair is
            // authorized, so a denied join never drops existing membership.
            leaveCurrentRoom(state, hub);
            hub.join(diagramId, member, { workspaceId, userId: user.id });
            state.joined = { workspaceId, diagramId };
            member.send({
              type: "snapshot",
              workspaceId,
              diagramId,
              version: diagram.version,
              document: diagram.document,
            });
            lastPresenceAt = -Infinity;
            hub.prunePresence(diagramId, diagram.document);
            hub.joinPresence(diagramId, member, {
              connectionId: randomUUID(),
              userId: user.id,
              displayName: user.displayName,
              cursor: null,
              nodeIds: [],
              edgeIds: [],
            });
          });
        } catch (error) {
          console.error(
            `Realtime join failed (${error instanceof Error ? error.name : "UnknownError"})`,
          );
          sendError(state, null, "INTERNAL_ERROR", "Unexpected server error.");
        }
      };

      const handleLeave = (): void => {
        leaveCurrentRoom(state, hub);
      };

      const handleOperation = async (
        operation: Record<string, unknown>,
      ): Promise<void> => {
        const opId = typeof operation.opId === "string" ? operation.opId : null;
        const joined = state.joined;
        if (!joined) {
          sendError(
            state,
            opId,
            "NOT_JOINED",
            "Join a diagram before sending operations.",
          );
          return;
        }
        try {
          await hub.run(joined.diagramId, async () => {
            if (state.closed) {
              return;
            }
            const user = await findSessionUser(database, auth.token);
            if (!user) {
              closeForSession(state, hub, opId);
              return;
            }
            if (!state.joined || state.joined.diagramId !== joined.diagramId) {
              sendError(
                state,
                opId,
                "NOT_JOINED",
                "Join a diagram before sending operations.",
              );
              return;
            }
            let outcome: Awaited<ReturnType<typeof applyDiagramOperation>>;
            try {
              outcome = await applyDiagramOperation(
                database,
                {
                  diagramId: joined.diagramId,
                  workspaceId: joined.workspaceId,
                  // Actor identity always comes from the live session, never
                  // from the message.
                  actorId: user.id,
                },
                operation,
              );
            } catch (error) {
              if (error instanceof InvalidDiagramMutationError) {
                sendError(
                  state,
                  opId,
                  "INVALID_OPERATION",
                  "The operation is not valid.",
                );
                return;
              }
              if (error instanceof DiagramOperationConflictError) {
                sendError(
                  state,
                  opId,
                  "CONFLICT",
                  "The operation conflicts with the current diagram.",
                );
                return;
              }
              if (error instanceof DiagramNotFoundError) {
                // Membership was revoked or the diagram disappeared. Stop
                // room delivery before returning the non-disclosing error.
                leaveCurrentRoom(state, hub);
                sendError(state, opId, "NOT_FOUND", "Diagram not found.");
                return;
              }
              console.error(
                `Realtime operation failed (${error instanceof Error ? error.name : "UnknownError"})`,
              );
              sendError(
                state,
                opId,
                "INTERNAL_ERROR",
                "Unexpected server error.",
              );
              return;
            }
            const { receipt, replayed, document } = outcome;
            // Acknowledge only after the service resolves, which is after the
            // database commit. A replay returns the original receipt and is
            // never broadcast again.
            member.send({
              type: "ack",
              opId: receipt.operation.opId,
              receipt,
              replayed,
            });
            if (!replayed) {
              hub.broadcast(joined.diagramId, {
                type: "broadcast",
                opId: receipt.operation.opId,
                version: receipt.version,
                operation: receipt.operation,
              });
              if (document) {
                hub.prunePresence(joined.diagramId, document);
              }
            }
          });
        } catch (error) {
          console.error(
            `Realtime operation failed (${error instanceof Error ? error.name : "UnknownError"})`,
          );
          sendError(state, opId, "INTERNAL_ERROR", "Unexpected server error.");
        }
      };

      const handlePresence = async ({
        cursor,
        nodeIds,
        edgeIds,
      }: RealtimePresenceMessage): Promise<void> => {
        const joined = state.joined;
        if (!joined) {
          sendError(
            state,
            null,
            "NOT_JOINED",
            "Join a diagram before sending presence.",
          );
          return;
        }
        await hub.run(joined.diagramId, async () => {
          if (state.closed || state.joined !== joined) {
            return;
          }
          const diagram = await checkJoinedAccess(joined);
          if (!diagram || state.closed || state.joined !== joined) {
            return;
          }
          const currentNodes = new Set(
            diagram.document.nodes.map((node) => node.id),
          );
          const currentEdges = new Set(
            diagram.document.edges.map((edge) => edge.id),
          );
          hub.updatePresence(joined.diagramId, member, {
            cursor,
            nodeIds: nodeIds.filter((id) => currentNodes.has(id)),
            edgeIds: edgeIds.filter((id) => currentEdges.has(id)),
          });
        });
      };

      socket.on("message", (data, isBinary) => {
        const parsed = isBinary
          ? null
          : parseClientMessage(rawDataToString(data));
        let sample: typeof queuedPresence = null;
        if (parsed?.ok && parsed.message.type === "presence") {
          const now = performance.now();
          if (now - lastPresenceAt < MIN_PRESENCE_INTERVAL_MS) {
            return;
          }
          lastPresenceAt = now;
          if (queuedPresence) {
            queuedPresence.message = parsed.message;
            return;
          }
          sample = { message: parsed.message };
          queuedPresence = sample;
        } else {
          // A join, leave or operation is an ordering boundary.
          queuedPresence = null;
        }
        // Serialize messages from one connection so join, operation and leave
        // keep their arrival order.
        state.messageChain = state.messageChain
          .then(async () => {
            if (state.closed) {
              return;
            }
            if (!parsed) {
              sendError(
                state,
                null,
                "INVALID_MESSAGE",
                "Messages must be UTF-8 JSON text.",
              );
              return;
            }
            if (!parsed.ok) {
              sendError(state, parsed.opId, parsed.code, parsed.message);
              return;
            }
            if (sample) {
              if (queuedPresence === sample) {
                queuedPresence = null;
              }
              await handlePresence(sample.message);
            } else if (parsed.message.type === "join") {
              await handleJoin(
                parsed.message.workspaceId,
                parsed.message.diagramId,
              );
            } else if (parsed.message.type === "leave") {
              handleLeave();
            } else if (parsed.message.type === "operation") {
              await handleOperation(parsed.message.operation);
            }
          })
          .catch((error: unknown) => {
            console.error(
              `Realtime message failed (${error instanceof Error ? error.name : "UnknownError"})`,
            );
            sendError(
              state,
              null,
              "INTERNAL_ERROR",
              "Unexpected server error.",
            );
          });
      });
    },
  );
}
