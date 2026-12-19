import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyError } from "fastify";
import type { AppConfig } from "./config.ts";
import type { Database } from "./db/client.ts";
import { createOriginGuard } from "./auth/guards.ts";
import { registerAuthRoutes } from "./auth/routes.ts";
import { registerCommentRoutes } from "./comments/routes.ts";
import { registerDecisionRoutes } from "./decisions/routes.ts";
import { registerDiagramRoutes } from "./diagrams/routes.ts";
import { errorBody } from "./errors.ts";
import { REALTIME_MAX_FRAME_BYTES } from "./realtime/protocol.ts";
import { DiagramRoomHub } from "./realtime/rooms.ts";
import { registerRealtimeRoutes } from "./realtime/routes.ts";
import { registerRevisionRoutes } from "./revisions/routes.ts";
import { registerWorkspaceRoutes } from "./workspaces/routes.ts";

declare module "fastify" {
  interface FastifyInstance {
    realtimeHub: DiagramRoomHub;
  }
}

export type CreateAppOptions = {
  config: AppConfig;
  database: Database;
};

export function createApp({ config, database }: CreateAppOptions) {
  const app = Fastify({ logger: false });
  const realtimeHub = new DiagramRoomHub();

  app.decorateRequest("authUser", null);
  app.decorate("realtimeHub", realtimeHub);
  app.register(cookie);
  // Register before routes so the upgrade handler intercepts /ws. The frame
  // bound is a transport limit; message shape and operation rules are checked
  // after a frame is accepted.
  app.register(websocket, {
    options: { maxPayload: REALTIME_MAX_FRAME_BYTES },
  });

  app.addHook("onRequest", createOriginGuard(config));

  app.setNotFoundHandler(async (_request, reply) => {
    return reply.code(404).send(errorBody("NOT_FOUND", "Resource not found."));
  });

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    // Body-too-large is a transport rejection distinct from malformed JSON:
    // the request simply exceeds the route's bodyLimit. Map it to a sanitized
    // 413 before the generic 500 path.
    if (
      typeof error.code === "string" &&
      error.code === "FST_ERR_CTP_BODY_TOO_LARGE"
    ) {
      return reply
        .code(413)
        .send(errorBody("PAYLOAD_TOO_LARGE", "Request body is too large."));
    }
    if (
      error.statusCode === 400 &&
      typeof error.code === "string" &&
      error.code.startsWith("FST_ERR_CTP")
    ) {
      return reply
        .code(400)
        .send(errorBody("INVALID_REQUEST", "Request body must be valid JSON."));
    }
    if (reply.sent) {
      return;
    }
    // Log only a sanitized marker; never log headers, cookies, body or DB URL.
    console.error(`Unhandled API error (${error.name})`);
    return reply
      .code(500)
      .send(errorBody("INTERNAL_ERROR", "Unexpected server error."));
  });

  app.get("/api/health", async () => ({ status: "ok" }));

  registerAuthRoutes(app, { config, database });
  registerWorkspaceRoutes(app, { config, database, realtimeHub });
  registerDiagramRoutes(app, { config, database, realtimeHub });
  registerCommentRoutes(app, { config, database });
  registerRevisionRoutes(app, { config, database });
  registerDecisionRoutes(app, { config, database });
  // The websocket plugin must load before its route is added so the route is
  // registered as an upgrade endpoint rather than a plain HTTP handler.
  app.register(async (instance) => {
    registerRealtimeRoutes(instance, {
      config,
      database,
      hub: realtimeHub,
    });
  });

  app.addHook("onClose", async () => {
    realtimeHub.closeAll();
  });

  return app;
}
