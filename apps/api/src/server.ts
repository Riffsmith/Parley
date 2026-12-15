import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createDatabase } from "./db/client.ts";

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const app = createApp({ config, database: database.db });

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) {
    return;
  }
  closing = true;
  console.log(`Shutting down Parley API (${signal})`);
  try {
    await app.close();
    await database.close();
    process.exit(0);
  } catch {
    process.exit(1);
  }
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  const address = await app.listen({ host: config.host, port: config.port });
  console.log(`Parley API listening at ${address}`);
} catch (error) {
  await database.close();
  throw error;
}
