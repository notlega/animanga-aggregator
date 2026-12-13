import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["server/index.ts"],
  outDir: "dist/server",
  format: "esm",
  platform: "node",
  // native module cannot be bundled
  external: ["better-sqlite3"],
  sourcemap: true,
  alias: {
    "@crawl": "./crawl",
    "@db": "./db",
    "@library": "./library",
    "@libs": "./libs",
    "@recs": "./recs",
    "@server": "./server",
  },
});
