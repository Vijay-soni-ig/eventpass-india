import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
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
    rollupOptions: {
      output: {
        // The text reader looks its language data up by file name (<lang>.traineddata.gz in a folder),
        // so that one file keeps its plain name instead of getting a content hash.
        assetFileNames: (asset) =>
          /\.traineddata\.gz$/.test(asset.names?.[0] ?? "") ? "assets/ocr/[name][extname]" : "assets/[name]-[hash][extname]",
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
