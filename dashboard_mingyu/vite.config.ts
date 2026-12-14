import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        tablet: fileURLToPath(new URL("./tablet.html", import.meta.url)),
        render: fileURLToPath(new URL("./render.html", import.meta.url)),
        telemetry: fileURLToPath(new URL("./telemetry.html", import.meta.url)),
      },
    },
  },
  server: {
    port: 5174,
    proxy: {
      "/ollama": {
        target: "http://localhost:11434",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ollama/, ""),
      },
      "/api": {
        target: "http://localhost:8000",
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
