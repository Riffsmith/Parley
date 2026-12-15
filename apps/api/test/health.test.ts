import { expect, test } from "vitest";
import { createApp } from "../src/app.ts";
import type { AppConfig } from "../src/config.ts";
import { createDatabase } from "../src/db/client.ts";

test("health responds without a database", async () => {
  const config: AppConfig = {
    host: "127.0.0.1",
    port: 3001,
    databaseUrl: "postgresql://unused@127.0.0.1:1/unused",
    appOrigin: "http://127.0.0.1:5173",
    secureCookies: false,
  };
  const database = createDatabase(config.databaseUrl);
  const app = createApp({ config, database: database.db });
  try {
    const response = await app.inject("/api/health");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  } finally {
    await app.close();
    await database.close();
  }
});
