import * as NodeURL from "node:url";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Vite reads the installed PDF viewer assets while loading its Node configuration.
import * as NodeFS from "node:fs";
import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import { tailwindPlugins } from "../vite/tailwind";

// PDF.js requests these files by their original names from its worker. Keep
// only the viewer assets in the standalone build, including the JS decoders.
const pdfRoot = new URL("../node_modules/pdfjs-dist/", import.meta.url);
const pdfAssets = new Map<string, URL>();
for (const directory of ["build", "cmaps", "standard_fonts", "wasm"]) {
  const folder = new URL(directory + "/", pdfRoot);
  for (const file of NodeFS.readdirSync(folder)) {
    if (
      /^(pdf\.worker\.min\.mjs|[\w-]+\.(bcmap|pfb|ttf)|(?:jbig2|openjpeg)_nowasm_fallback\.js)$/.test(
        file,
      )
    )
      pdfAssets.set("assets/" + file, new URL(file, folder));
  }
}

export default defineConfig({
  base: "./",
  publicDir: false,
  resolve: { alias: { "~": NodeURL.fileURLToPath(new URL("../src", import.meta.url)) } },
  plugins: [
    react(),
    ...tailwindPlugins(false),
    {
      name: "raven-pdf-assets",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const name = req.url?.split("?")[0]?.slice(1) ?? "";
          const file = pdfAssets.get(name);
          if (!file) return next();
          res.setHeader(
            "Content-Type",
            name.endsWith("js") ? "text/javascript" : "application/octet-stream",
          );
          res.end(NodeFS.readFileSync(file));
        });
      },
      generateBundle() {
        for (const [fileName, file] of pdfAssets)
          this.emitFile({ type: "asset", fileName, source: NodeFS.readFileSync(file) });
      },
    },
  ],
  build: { outDir: "../dist/accounting", emptyOutDir: true, license: true },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: "http://127.0.0.1:43771",
        changeOrigin: true,
        headers: { origin: "http://127.0.0.1:43771" },
      },
    },
  },
});
