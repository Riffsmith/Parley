import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["apps/**/*.test.ts", "packages/**/*.test.ts"],
    // Database integration suites share one isolated test database and truncate
    // between tests, so files must not run concurrently against each other.
    fileParallelism: false,
  },
});
