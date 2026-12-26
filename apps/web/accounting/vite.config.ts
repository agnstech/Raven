import * as NodeURL from "node:url";
import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import { tailwindPlugins } from "../vite/tailwind";

export default defineConfig({
  base: "./",
  publicDir: false,
  resolve: { alias: { "~": NodeURL.fileURLToPath(new URL("../src", import.meta.url)) } },
  plugins: [react(), ...tailwindPlugins(false)],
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
