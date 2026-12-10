import { defineConfig } from "vitest/config";
import path from "path";

// Measurement harness for the floor plan import (tools/floorplan-eval). Kept apart from vitest.config.ts so `npm run test:unit` never runs it.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  test: { environment: "jsdom", include: ["tools/floorplan-eval/*.eval.ts"], testTimeout: 30 * 60 * 1000 },
});
