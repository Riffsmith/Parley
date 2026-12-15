import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";

export type Database = NodePgDatabase<typeof schema>;

export type DatabaseHandle = {
  db: Database;
  pool: Pool;
  close: () => Promise<void>;
};

/**
 * Creates the PostgreSQL connection pool and Drizzle instance. The pool
 * connects lazily, so simply constructing it does not require a reachable
 * server (health checks stay independent of database availability).
 */
export function createDatabase(databaseUrl: string): DatabaseHandle {
  const pool = new Pool({ connectionString: databaseUrl });
  pool.on("error", () => {
    // Prevent an idle-client error from crashing the process. Details are
    // intentionally not logged here because they can include connection data.
    console.error("PostgreSQL pool reported an idle client error");
  });
  const db = drizzle(pool, { schema });
  return {
    db,
    pool,
    close: async () => {
      await pool.end();
    },
  };
}
