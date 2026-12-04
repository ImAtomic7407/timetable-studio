import path from "node:path";
import { defineConfig } from "vitest/config";

/** Quick checks that need no server, no browser and no data: `npm test`. */
export default defineConfig({
  resolve: {
    alias: {
      "@core": path.resolve(__dirname, "../shared/timetable-core/src"),
      "@face": path.resolve(__dirname, "../shared/face-engine"),
    },
  },
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "node" },
});
