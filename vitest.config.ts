import { defineConfig } from "vitest/config";
import path from "path";

// Unit tests for pure modules (no React). jsdom provides DOMParser for the SVG reader.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  test: { environment: "jsdom", include: ["src/**/*.test.ts"] },
});
