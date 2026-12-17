import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { AppConfig } from "../src/config.ts";
import { createDatabase, type DatabaseHandle } from "../src/db/client.ts";

export const TEST_ORIGIN = "http://127.0.0.1:5173";

// Allow `pnpm test` from the repo root to reuse the root .env in the same way
// the API scripts do. Explicit environment variables always win.
const rootEnvPath = fileURLToPath(new URL("../../../.env", import.meta.url));
if (!process.env.TEST_DATABASE_URL && existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

/**
 * Resolves the isolated test database. Refuses a missing URL, a value equal to
 * DATABASE_URL, or a database name without an explicit test marker so tests can
 * never reset or drift into development data.
 */
export function requireTestDatabaseUrl(): string {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required for database integration tests. Create a separate test database (for example parley_test) and set TEST_DATABASE_URL.",
    );
  }
  const developmentUrl = process.env.DATABASE_URL;
  if (developmentUrl && developmentUrl.trim() === testUrl.trim()) {
    throw new Error(
      "TEST_DATABASE_URL must not point at the development database",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(testUrl);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL URL");
  }
  const databaseName = parsed.pathname.replace(/^\//, "");
  if (!/test/i.test(databaseName)) {
    throw new Error(
      `Refusing to run tests against database "${databaseName}": the name must contain an explicit test marker such as "test"`,
    );
  }
  return testUrl;
}

export function testConfig(
  databaseUrl: string,
  overrides: Partial<AppConfig> = {},
): AppConfig {
  return {
    host: "127.0.0.1",
    port: 3001,
    databaseUrl,
    appOrigin: TEST_ORIGIN,
    secureCookies: false,
    ...overrides,
  };
}

export async function createTestDatabase(): Promise<
  DatabaseHandle & { url: string }
> {
  const url = requireTestDatabaseUrl();
  const handle = createDatabase(url);
  await migrate(drizzle(handle.pool), {
    migrationsFolder: fileURLToPath(
      new URL("../db/migrations", import.meta.url),
    ),
  });
  return { ...handle, url };
}

export async function clearTestData(handle: DatabaseHandle): Promise<void> {
  await handle.pool.query(
    "TRUNCATE TABLE diagram_thread_replies, diagram_threads, diagram_decisions, diagram_revisions, diagrams, workspace_memberships, workspaces, sessions, users RESTART IDENTITY CASCADE",
  );
}
