import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["server/index.ts"],
  outDir: "dist/server",
  format: "esm",
  platform: "node",
  sourcemap: true,
  // native module cannot be bundled
  deps: {
    neverBundle: ["better-sqlite3"],
  },
  alias: {
    "@crawl": "./crawl",
    "@db": "./db",
    "@library": "./library",
    "@libs": "./libs",
    "@recs": "./recs",
    "@server": "./server",
  },
});
