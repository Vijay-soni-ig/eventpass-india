import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
    // GitHub Codespaces serves the preview from <name>-8080.app.github.dev (development server only).
    allowedHosts: [".app.github.dev"],
    proxy: {
      "/api": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
      // Uploaded local-development assets are served by the API server.
      // Proxy them through the Vite dev origin so browser URLs returned as
      // http(s)://<frontend-host>/uploads/... resolve in Codespaces.
      "/uploads": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
  plugins: [react()],
  build: {
    // terser output is a few percent smaller than the default minifier; the total JS budget is tight.
    minify: "terser",
    rollupOptions: {
      output: {
        // The optional text reader (stall-number OCR) loads only on demand. Its engine, worker and language data go in
        // assets/ocr/ (kept out of the initial-load size budget). The language data keeps its plain file name because the
        // reader looks it up as <lang>.traineddata.gz in a folder.
        assetFileNames: (asset) => {
          const name = asset.names?.[0] ?? "";
          if (/\.traineddata\.gz$/.test(name)) return "assets/ocr/[name][extname]";
          if (/^tesseract-core.*\.wasm\.js$/.test(name) || name === "worker.min.js") return "assets/ocr/[name]-[hash][extname]";
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // See the file: async functions are native in every browser we build for.
      "regenerator-runtime/runtime": path.resolve(__dirname, "./src/lib/noRegeneratorRuntime.ts"),
    },
  },
}));
