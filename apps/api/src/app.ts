import cookie from "@fastify/cookie";
import Fastify, { type FastifyError } from "fastify";
import type { AppConfig } from "./config.ts";
import type { Database } from "./db/client.ts";
import { createOriginGuard } from "./auth/guards.ts";
import { registerAuthRoutes } from "./auth/routes.ts";
import { registerDiagramRoutes } from "./diagrams/routes.ts";
import { errorBody } from "./errors.ts";
import { registerWorkspaceRoutes } from "./workspaces/routes.ts";

export type CreateAppOptions = {
  config: AppConfig;
  database: Database;
};

export function createApp({ config, database }: CreateAppOptions) {
  const app = Fastify({ logger: false });

  app.decorateRequest("authUser", null);
  app.register(cookie);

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
  registerWorkspaceRoutes(app, { config, database });
  registerDiagramRoutes(app, { config, database });

  return app;
}
