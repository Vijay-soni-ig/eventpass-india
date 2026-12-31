import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

/**
 * The Android and iPhone apps are this same website, built with APP_BUILD=1 (npm run build:app): src/lib/nativeApp.ts
 * is swapped for the app's own, and the parts only a website needs are left out. See mobile/README.md.
 */
const appBuild = process.env.APP_BUILD === "1";
if (appBuild) {
  for (const name of ["VITE_API_URL", "VITE_SITE_URL"]) {
    if (!/^https?:\/\/[^/]+$/.test(process.env[name] ?? "")) throw new Error(`${name} must be a web address without a path, such as https://exhibittix.com`);
  }
}
/** No analytics in the app: the store pages then say truthfully that it does not track anyone. */
const withoutAnalytics = {
  name: "app-without-analytics",
  transformIndexHtml: (html: string) => html.replace(/\s*<!-- Google tag[\s\S]*?-->\s*<script src="\/analytics\.js"><\/script>/, ""),
};

/** The API address, written into the page so public/early-event.js can start the event request before the app has loaded. */
const apiBase = {
  name: "api-base",
  transformIndexHtml: (html: string) => html.replace("__API_BASE__", /^https?:\/\/[^/]+$/.test(process.env.VITE_API_URL ?? "") ? (process.env.VITE_API_URL as string) : ""),
};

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
      "/embed": { target: "http://localhost:4000", changeOrigin: true },
      "/uploads": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
  plugins: [react(), apiBase, ...(appBuild ? [withoutAnalytics] : [])],
  build: {
    ...(appBuild ? { outDir: "mobile/www", emptyOutDir: true } : {}),
    // terser output is a few percent smaller than the default minifier; the total JS budget is tight.
    minify: "terser",
    // A second look finds what the first one uncovered; modules and ES2020 are what every browser we build for reads.
    terserOptions: { ecma: 2020, module: true, compress: { passes: 4 } },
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
        // three.js (the 3D hall's engine) is fetched only when someone opens the 3D view of a floor plan, like the
        // OCR engine above. It gets its own chunk in assets/3d/, kept out of the total-size budget; our own 3D code
        // stays in normal chunks and is counted.
        manualChunks: (id) => (/[\\/]node_modules[\\/]three[\\/]/.test(id) ? "three-engine" : /[\\/]node_modules[\\/]pdfjs-dist[\\/]/.test(id) ? "pdf-reader" : undefined),
        chunkFileNames: (chunk) => (chunk.name === "three-engine" ? "assets/3d/[name]-[hash].js" : chunk.name === "pdf-reader" ? "assets/pdf/[name]-[hash].js" : "assets/[name]-[hash].js"),
      },
    },
  },
  resolve: {
    alias: {
      // Before "@", which would match it too.
      ...(appBuild ? { "@/lib/nativeApp": path.resolve(__dirname, "./mobile/web/nativeApp.ts") } : {}),
      "@": path.resolve(__dirname, "./src"),
      // See the file: async functions are native in every browser we build for.
      "regenerator-runtime/runtime": path.resolve(__dirname, "./src/lib/noRegeneratorRuntime.ts"),
      // dxf-parser's logger; the file says why.
      loglevel: path.resolve(__dirname, "./src/lib/quietLog.ts"),
    },
  },
}));
