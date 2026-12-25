import {
  parseStripValues,
  resolveStripValues,
  selectSources,
} from "@db/build-db";
import { CliError } from "@libs/cli";
import { MEDIA_TYPES, PROVIDERS } from "@libs/consts";
import { describe, expect, it } from "vitest";

describe("selectSources", () => {
  it("keeps every partition when no strip flags are set", () => {
    expect(selectSources(new Set(), new Set(MEDIA_TYPES))).toHaveLength(5);
  });

  it("drops excluded providers", () => {
    const sources = selectSources(new Set(["mangabaka"]), new Set(MEDIA_TYPES));

    expect(sources).toHaveLength(4);
    expect(sources.some(([provider]) => provider === "mangabaka")).toBe(false);
  });

  it("drops disabled types", () => {
    const sources = selectSources(new Set(), new Set(["manga"]));

    expect(sources).toEqual([
      ["anilist", "manga"],
      ["mangabaka", "manga"],
      ["mal", "manga"],
    ]);
  });
});

describe("parseStripValues", () => {
  it("returns an empty set when the flag is absent", () => {
    expect(parseStripValues(undefined, MEDIA_TYPES, "--types")).toEqual(
      new Set(),
    );
  });

  it("parses comma-separated values with spaces", () => {
    expect(
      parseStripValues("mangabaka, mal", PROVIDERS, "--exclude-providers"),
    ).toEqual(new Set(["mangabaka", "mal"]));
  });

  it("fails on an unknown value", () => {
    expect(() =>
      parseStripValues("mangabaka2", PROVIDERS, "--exclude-providers"),
    ).toThrow(CliError);
  });

  it("fails on a value list with no entries", () => {
    expect(() => parseStripValues(" , ", MEDIA_TYPES, "--types")).toThrow(
      CliError,
    );
  });
});

describe("resolveStripValues", () => {
  it("resolves absent flags to the full source list without --prune", () => {
    const strip = resolveStripValues({}, false);

    expect(strip.excludedProviders.size).toBe(0);
    expect(strip.enabledTypes).toEqual(new Set(MEDIA_TYPES));
    expect(
      selectSources(strip.excludedProviders, strip.enabledTypes),
    ).toHaveLength(5);
  });

  it("passes narrowed types with --prune", () => {
    const strip = resolveStripValues({ types: "manga" }, true);

    expect(strip.enabledTypes).toEqual(new Set(["manga"]));
  });

  it("fails on narrowed types without --prune", () => {
    expect(() => resolveStripValues({ types: "manga" }, false)).toThrow(
      CliError,
    );
  });

  it("fails on an excluded provider without --prune", () => {
    expect(() =>
      resolveStripValues({ "exclude-providers": "mangabaka" }, false),
    ).toThrow(CliError);
  });
});
