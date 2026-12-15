export type AppConfig = {
  host: string;
  port: number;
  databaseUrl: string;
  appOrigin: string;
  secureCookies: boolean;
};

/**
 * Validates server-side environment settings. DATABASE_URL and APP_ORIGIN are
 * required in every environment, including tests, so misconfiguration fails
 * fast instead of surfacing later as an opaque database or origin failure.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const host = env.API_HOST ?? "127.0.0.1";
  if (host.trim().length === 0) {
    throw new Error("API_HOST must not be empty");
  }

  const port = Number(env.API_PORT ?? "3001");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("API_PORT must be an integer from 1 to 65535");
  }

  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }
  let databaseProtocol: string;
  try {
    databaseProtocol = new URL(databaseUrl).protocol;
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL");
  }
  if (databaseProtocol !== "postgres:" && databaseProtocol !== "postgresql:") {
    throw new Error(
      "DATABASE_URL must use the postgres or postgresql protocol",
    );
  }

  const appOrigin = env.APP_ORIGIN;
  if (!appOrigin) {
    throw new Error("APP_ORIGIN is required");
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(appOrigin);
  } catch {
    throw new Error("APP_ORIGIN must be a valid absolute URL origin");
  }
  if (
    (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") ||
    parsedOrigin.origin !== appOrigin
  ) {
    throw new Error(
      "APP_ORIGIN must be an exact http(s) origin with no path or trailing slash",
    );
  }

  return {
    host,
    port,
    databaseUrl,
    appOrigin,
    secureCookies: parsedOrigin.protocol === "https:",
  };
}
