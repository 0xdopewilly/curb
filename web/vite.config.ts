import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Preloads the fonts the first screen is laid out in, so the title and nav
 * do not reflow (and shift) when the web fonts arrive.
 */
function preloadFonts(patterns: RegExp[]): Plugin {
  return {
    name: "curb-preload-fonts",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((f) => patterns.some((p) => p.test(f)));
        return files.map((f) => ({
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", href: `/${f}`, crossorigin: "" },
          injectTo: "head-prepend" as const,
        }));
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadFonts([/michroma-latin-400-normal-[^.]+\.woff2$/, /ibm-plex-sans-latin-400-normal-[^.]+\.woff2$/])],
  // deployments/*.json lives one level up, next to the contracts.
  server: { fs: { allow: [".."] } },
  define: { global: "globalThis" },
  build: { target: "es2022", chunkSizeWarningLimit: 1600 },
});
