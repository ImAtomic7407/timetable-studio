import { defineConfig } from "vitest/config";
import path from "path";

/**
 * Tests run against a real, throwaway Postgres booted by
 * scripts/with-embedded-pg.mjs (see the "test" npm script), which sets
 * DATABASE_URL before vitest starts. globalSetup then applies the committed
 * migrations and the seed once. Files run sequentially because they share the
 * one database and reset it between tests.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@core": path.resolve(__dirname, "../shared/timetable-core/src"),
    },
  },
  test: {
    include: [
      "test/**/*.test.ts",
      "../shared/timetable-core/test/**/*.test.ts",
      "../app/src/**/*.test.ts",
    ],
    globalSetup: "./test/globalSetup.ts",
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
