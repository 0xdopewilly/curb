import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // deployments/*.json lives one level up, next to the contracts.
  server: { fs: { allow: [".."] } },
  define: { global: "globalThis" },
  build: { target: "es2022", chunkSizeWarningLimit: 1600 },
});
