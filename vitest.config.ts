import { defineConfig } from "vitest/config";

export default defineConfig({
  // node-only pipeline + server code: crawlers, taxonomy, build-db, rec engine.
  // browser-bound component tests, if they ever appear, should get their
  // own project entry with environment "jsdom" instead of flipping this one.
  test: {
    environment: "node",
    include: ["__tests__/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/dist-server/**"],
    // tests import describe/it/expect explicitly - keeps biome's
    // noUndeclaredGlobals happy and grep-friendly
    globals: false,
  },
  resolve: {
    alias: [
      {
        find: "@crawl",
        replacement: new URL("./crawl", import.meta.url).pathname,
      },
      { find: "@db", replacement: new URL("./db", import.meta.url).pathname },
      {
        find: "@library",
        replacement: new URL("./library", import.meta.url).pathname,
      },
      {
        find: "@libs",
        replacement: new URL("./libs", import.meta.url).pathname,
      },
      {
        find: "@recs",
        replacement: new URL("./recs", import.meta.url).pathname,
      },
      {
        find: "@scripts",
        replacement: new URL("./scripts", import.meta.url).pathname,
      },
      {
        find: "@server",
        replacement: new URL("./server", import.meta.url).pathname,
      },
    ],
  },
});
