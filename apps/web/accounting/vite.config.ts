import * as NodeURL from "node:url";
import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import { tailwindPlugins } from "../vite/tailwind";

export default defineConfig({
  base: "./",
  publicDir: false,
  resolve: { alias: { "~": NodeURL.fileURLToPath(new URL("../src", import.meta.url)) } },
  plugins: [
    react(),
    ...tailwindPlugins(false),
    {
      name: "portable-accounting-demo",
      apply: "build",
      transformIndexHtml: {
        order: "post",
        handler(html, context) {
          // Keep the demo usable by double-clicking the built file, including offline.
          return html.replace(
            /<script [^>]*src="\.\/([^"]+)"[^>]*><\/script>|<link [^>]*href="\.\/([^"]+\.css)"[^>]*>/g,
            (_, js: string, css: string) => {
              const asset = context.bundle?.[js || css];
              if (!asset) throw new Error("Missing accounting asset");
              return asset.type === "chunk"
                ? '<script type="module">' +
                    asset.code.replaceAll("</script", "<\\/script") +
                    "</script>"
                : "<style>" + asset.source + "</style>";
            },
          );
        },
      },
    },
  ],
  build: {
    outDir: "../dist/accounting",
    emptyOutDir: true,
    assetsInlineLimit: 150000,
    modulePreload: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
