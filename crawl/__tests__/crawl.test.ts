import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeCheckpoint } from "../libs/checkpoint";
import { crawl } from "../libs/crawl";
import type {
  CrawlPair,
  NormalisedEntry,
  PageAdapter,
  PageResult,
} from "../types";

describe("crawl", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "crawl-runner-"));

    // crawl() creates this too, but fixtures below write into it first
    await mkdir(dirname(outPath()), { recursive: true });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const pair: CrawlPair = { provider: "anilist", type: "anime" };
  const outPath = () => join(dir, "raw", "anilist-anime.jsonl");

  const entry = (n: number): NormalisedEntry => ({
    provider: "anilist",
    externalId: String(n),
    refs: {},
    type: "anime",
    titles: { romaji: `t${n}`, english: null, native: null },
    genres: [],
    tags: [],
    studios: [],
    staff: [],
    score: null,
    scoreRaw: null,
    popularity: null,
    popularityRank: null,
    format: null,
    status: null,
    seasonYear: null,
    startYear: null,
    synopsis: null,
  });

  function mockAdapter(pages: PageResult[]): PageAdapter {
    return {
      provider: "anilist",
      async fetchPage(page, type) {
        expect(type).toBe("anime");

        const result = pages[page - 1];

        if (result === undefined) {
          throw new Error(`unexpected page request ${page}`);
        }

        return result;
      },
    };
  }

  it("walks pages in order, stops on hasNextPage false, clears checkpoint", async () => {
    const adapter = mockAdapter([
      { entries: [entry(1), entry(2)], hasNextPage: true },
      { entries: [entry(3)], hasNextPage: false },
    ]);

    const result = await crawl(pair, adapter, { dataDir: dir });

    expect(result).toEqual({ totalEntries: 3, pagesCrawled: 2 });

    const file = await readFile(outPath(), "utf-8");
    const lines = file.trimEnd().split("\n");

    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[2]).externalId).toBe("3");

    // checkpoint cleared on completion
    await expect(readFile(`${outPath()}.state.json`)).rejects.toThrow();
  });

  it("refuses to clobber an existing output on fresh run", async () => {
    await writeFile(outPath(), "existing\n", "utf-8");

    await expect(
      crawl(pair, mockAdapter([]), { dataDir: dir }),
    ).rejects.toThrow(/output exists/);
  });

  it("resumes from checkpoint with no duplicate lines", async () => {
    // simulate: page 1 done, crash before page 2. session totals count this
    // run only, the file holds both entries
    const adapter = mockAdapter([
      { entries: [], hasNextPage: false },
      { entries: [entry(2)], hasNextPage: false },
    ]);

    await writeFile(outPath(), `${JSON.stringify(entry(1))}\n`, "utf-8");
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "anime",
      nextPage: 2,
      outPath: outPath(),
      entryCount: 1,
    });

    const result = await crawl(pair, adapter, {
      dataDir: dir,
      resumePath: outPath(),
    });

    expect(result).toEqual({ totalEntries: 1, pagesCrawled: 1 });

    const lines = (await readFile(outPath(), "utf-8")).trimEnd().split("\n");

    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).externalId).toBe("1");
    expect(JSON.parse(lines[1]).externalId).toBe("2");
  });

  it("truncates a partial trailing line before resuming", async () => {
    const adapter = mockAdapter([
      { entries: [], hasNextPage: false },
      { entries: [entry(2)], hasNextPage: false },
    ]);

    await writeFile(
      outPath(),
      `${JSON.stringify(entry(1))}\n{"provider":"an`,
      "utf-8",
    );
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "anime",
      nextPage: 2,
      outPath: outPath(),
      entryCount: 1,
    });

    await crawl(pair, adapter, { dataDir: dir, resumePath: outPath() });

    const lines = (await readFile(outPath(), "utf-8")).trimEnd().split("\n");

    expect(lines).toHaveLength(2);
    expect(() => JSON.parse(lines[0])).not.toThrow();
  });

  it("throws on checkpoint type mismatch", async () => {
    await writeFile(outPath(), "", "utf-8");
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "manga",
      nextPage: 2,
      outPath: outPath(),
      entryCount: 0,
    });

    await expect(
      crawl(pair, mockAdapter([]), { dataDir: dir, resumePath: outPath() }),
    ).rejects.toThrow(/checkpoint type mismatch/);
  });

  it("throws on checkpoint outPath mismatch", async () => {
    await writeFile(outPath(), "", "utf-8");
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "anime",
      nextPage: 2,
      outPath: "data/raw/other.jsonl",
      entryCount: 0,
    });

    await expect(
      crawl(pair, mockAdapter([]), { dataDir: dir, resumePath: outPath() }),
    ).rejects.toThrow(/checkpoint outPath mismatch/);
  });

  it("throws on missing checkpoint for resume", async () => {
    await writeFile(outPath(), "data\n", "utf-8");

    await expect(
      crawl(pair, mockAdapter([]), { dataDir: dir, resumePath: outPath() }),
    ).rejects.toThrow(/no usable checkpoint/);
  });

  it("throws on resume path mismatch", async () => {
    await writeFile(outPath(), "data\n", "utf-8");

    await expect(
      crawl(pair, mockAdapter([]), {
        dataDir: dir,
        resumePath: "data/raw/other.jsonl",
      }),
    ).rejects.toThrow(/--resume must point at/);
  });

  it("throws on adapter provider mismatch", async () => {
    const wrong: PageAdapter = {
      provider: "mal",
      fetchPage: async () => ({ entries: [], hasNextPage: false }),
    };

    await expect(crawl(pair, wrong, { dataDir: dir })).rejects.toThrow(
      /adapter mismatch/,
    );
  });
});
