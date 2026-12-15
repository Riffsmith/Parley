import { defineConfig } from "drizzle-kit";

// Generation reads only the TypeScript schema; DATABASE_URL is used by the
// separate migrate command (src/db/migrate.ts).
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./db/migrations",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ?? "postgresql://unused@127.0.0.1:5432/unused",
  },
  strict: true,
});
