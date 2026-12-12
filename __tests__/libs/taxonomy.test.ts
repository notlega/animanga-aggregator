import {
  buildTaxonomy,
  TaxonomyEntrySchema,
  type TaxonomyFile,
  TaxonomyFileSchema,
} from "@libs/taxonomy";
import { normaliseText } from "@libs/text";
import { describe, expect, it } from "vitest";

const fixture: TaxonomyFile = {
  version: 1,
  entries: [
    {
      id: "sci-fi",
      name: "Sci-Fi",
      kind: "genre",
      adult: false,
      note: "",
      aliases: {
        anilist: ["Sci-Fi"],
        mal: ["Sci-Fi"],
        mangabaka: ["Science Fiction"],
        anidb: [],
        comick: [],
      },
    },
    {
      id: "time-travel",
      name: "Time Travel",
      kind: "tag",
      adult: false,
      note: "",
      aliases: {
        anilist: ["Time Travel"],
        mal: [],
        mangabaka: ["Time Leap"],
        anidb: [],
        comick: [],
      },
    },
    {
      id: "shounen",
      name: "Shounen",
      kind: "demographic",
      adult: false,
      note: "",
      aliases: {
        anilist: ["Shounen"],
        mal: ["Shounen"],
        mangabaka: ["Shounen"],
        anidb: [],
        comick: [],
      },
    },
  ],
};

describe("normalizeLabel", () => {
  it("lowercases, strips punctuation, squeezes whitespace", () => {
    expect(normaliseText("Sci-Fi")).toBe("sci fi");
    expect(normaliseText("  Time   Travel ")).toBe("time travel");
    expect(normaliseText("4-koma")).toBe("4 koma");
  });
});

describe("TaxonomyFileSchema", () => {
  it("accepts valid file", () => {
    expect(() => TaxonomyFileSchema.parse(fixture)).not.toThrow();
  });

  it("rejects duplicate ids", () => {
    const dup = {
      version: 1,
      entries: [fixture.entries[0], { ...fixture.entries[1], id: "sci-fi" }],
    };

    expect(() => TaxonomyFileSchema.parse(dup)).toThrow(
      /duplicate taxonomy id/,
    );
  });

  it("rejects aliases colliding across entries", () => {
    const dup: TaxonomyFile = {
      version: 1,
      entries: [
        fixture.entries[0],
        {
          ...fixture.entries[1],
          id: "other",
          aliases: {
            anilist: [],
            mal: [],
            mangabaka: ["Science Fiction"],
            anidb: [],
            comick: [],
          },
        },
      ],
    };

    expect(() => TaxonomyFileSchema.parse(dup)).toThrow(
      /collides with|duplicate alias/,
    );
  });

  it("rejects loose collisions that differ only by punctuation", () => {
    const dup: TaxonomyFile = {
      version: 1,
      entries: [
        fixture.entries[0],
        {
          ...fixture.entries[1],
          id: "other",
          aliases: {
            anilist: [],
            mal: [],
            mangabaka: ["Science: Fiction"],
            anidb: [],
            comick: [],
          },
        },
      ],
    };

    expect(() => TaxonomyFileSchema.parse(dup)).toThrow(/collides with/);
  });

  it("rejects non-kebab ids", () => {
    const bad = {
      version: 1,
      entries: [{ ...fixture.entries[0], id: "SciFi" }],
    };

    expect(() => TaxonomyFileSchema.parse(bad)).toThrow();
  });

  it("fills missing aliases via prefault", () => {
    const { aliases: _aliases, ...entry } = fixture.entries[0];
    const parsed = TaxonomyEntrySchema.parse(entry);

    expect(parsed.aliases).toEqual({
      anilist: [],
      mal: [],
      mangabaka: [],
      anidb: [],
      comick: [],
    });
  });
});

describe("buildTaxonomy().match", () => {
  const taxonomy = buildTaxonomy(TaxonomyFileSchema.parse(fixture));

  it("matches exact alias per provider", () => {
    expect(taxonomy.match("mangabaka", "Science Fiction")?.id).toBe("sci-fi");
    expect(taxonomy.match("anilist", "Time Travel")?.id).toBe("time-travel");
  });

  it("matches canonical name for any provider", () => {
    expect(taxonomy.match("mal", "Time Travel")?.id).toBe("time-travel");
  });

  it("matches loosely (case, punctuation, spacing)", () => {
    expect(taxonomy.match("anilist", "sci-fi")?.id).toBe("sci-fi");
    expect(taxonomy.match("anilist", "  TIME travel ")?.id).toBe("time-travel");
  });

  it("matches cross-provider via loose name", () => {
    expect(taxonomy.match("mangabaka", "Time Travel")?.id).toBe("time-travel");
  });

  it("returns null for unknown labels", () => {
    expect(taxonomy.match("anilist", "Isekai Chess")).toBeNull();
  });

  it("carries kind and adult flags", () => {
    const hit = taxonomy.match("mal", "Shounen");

    expect(hit?.kind).toBe("demographic");
    expect(hit?.adult).toBe(false);
  });
});
