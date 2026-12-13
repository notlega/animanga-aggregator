import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

function src(dir: string): string {
  return fileURLToPath(new URL(`./src/${dir}`, import.meta.url));
}

const rpcProxy = {
  // hono api lives on the second dev process
  "/rpc": "http://localhost:5174",
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist/web" },
  resolve: {
    alias: {
      "@components": src("components"),
      "@db": fileURLToPath(new URL("./db", import.meta.url)),
      "@lib": src("lib"),
      "@libs": fileURLToPath(new URL("./libs", import.meta.url)),
      "@routes": src("routes"),
      "@styles": src("styles"),
    },
  },
  server: {
    proxy: rpcProxy,
  },
  preview: {
    proxy: rpcProxy,
  },
});
