import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { loadConfig } from "../config.ts";
import { createDatabase } from "./client.ts";
import { MIGRATIONS_FOLDER } from "./migrations-path.ts";

// Applies committed migrations explicitly. This command never drops or resets
// data and is separate from application startup.
const config = loadConfig();
const database = createDatabase(config.databaseUrl);
try {
  await migrate(drizzle(database.pool), {
    migrationsFolder: fileURLToPath(
      new URL(MIGRATIONS_FOLDER, import.meta.url),
    ),
  });
  console.log("Database migrations applied");
} finally {
  await database.close();
}
