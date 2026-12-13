import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { writeCheckpoint } from "@crawl/libs/checkpoint";
import { crawl } from "@crawl/libs/crawl";
import type {
  CrawlPair,
  NormalisedEntry,
  PageAdapter,
  PageResult,
  PartitionSpec,
} from "@crawl/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const gunzipAsync = promisify(gunzip);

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

  const specs: PartitionSpec[] = [
    { key: "anime-TV-false" },
    { key: "anime-MOVIE-false" },
  ];

  const entry = (n: number): NormalisedEntry => ({
    provider: "anilist",
    externalId: String(n),
    refs: {},
    type: "anime",
    titles: { romaji: `t${n}`, english: null, native: null },
    country: null,
    coverUrl: null,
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

  /** pages keyed by "partition:page" */
  function mockAdapter(pages: Record<string, PageResult>): PageAdapter {
    return {
      provider: "anilist",
      partitions: () => specs,
      async fetchPage(spec, page, type) {
        expect(type).toBe("anime");

        const result = pages[`${spec.key}:${page}`];

        if (result === undefined) {
          throw new Error(`unexpected page request ${spec.key}:${page}`);
        }

        return result;
      },
    };
  }

  it("walks partitions in order, checkpoints per page, clears at the end", async () => {
    const adapter = mockAdapter({
      "anime-TV-false:1": { entries: [entry(1), entry(2)], hasNextPage: true },
      "anime-TV-false:2": { entries: [entry(3)], hasNextPage: false },
      "anime-MOVIE-false:1": { entries: [entry(4)], hasNextPage: false },
    });

    const result = await crawl(pair, adapter, { dataDir: dir });

    expect(result).toEqual({ totalEntries: 4, pagesCrawled: 3 });

    const file = await readFile(outPath(), "utf-8");
    const lines = file.trimEnd().split("\n");

    expect(lines).toHaveLength(4);
    expect(JSON.parse(lines[3]).externalId).toBe("4");

    // checkpoint cleared on completion
    await expect(readFile(`${outPath()}.state.json`)).rejects.toThrow();
  });

  it("refuses to clobber an existing output on fresh run", async () => {
    await writeFile(outPath(), "existing\n", "utf-8");

    await expect(
      crawl(pair, mockAdapter({}), { dataDir: dir }),
    ).rejects.toThrow(/output exists/);
  });

  it("archives a completed output and recrawls when archive is set", async () => {
    const adapter = mockAdapter({
      "anime-TV-false:1": { entries: [entry(1)], hasNextPage: false },
      "anime-MOVIE-false:1": { entries: [entry(2)], hasNextPage: false },
    });

    await writeFile(outPath(), "existing\n", "utf-8");

    const result = await crawl(pair, adapter, { dataDir: dir, archive: true });

    expect(result).toEqual({ totalEntries: 2, pagesCrawled: 2 });

    const archives = (await readdir(join(dir, "raw"))).filter((name) =>
      name.endsWith(".jsonl.gz"),
    );

    expect(archives).toHaveLength(1);
    expect(archives[0]).toMatch(/^\d+-anilist-anime\.jsonl\.gz$/);

    const archived = await gunzipAsync(
      await readFile(join(dir, "raw", archives[0])),
    );

    expect(archived.toString()).toBe("existing\n");

    const lines = (await readFile(outPath(), "utf-8")).trimEnd().split("\n");

    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).externalId).toBe("1");
  });

  it("refuses to archive an incomplete crawl", async () => {
    await writeFile(outPath(), "data\n", "utf-8");
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "anime",
      outPath: outPath(),
      entryCount: 1,
      partitions: [{ key: "anime-TV-false", nextPage: 2, done: false }],
    });

    await expect(
      crawl(pair, mockAdapter({}), { dataDir: dir, archive: true }),
    ).rejects.toThrow(/incomplete crawl/);
  });

  it("resumes inside the exact partition it died in", async () => {
    // simulate: partition 1 done, partition 2 page 1 done, crash before page 2
    const adapter = mockAdapter({
      "anime-MOVIE-false:2": { entries: [entry(9)], hasNextPage: false },
    });

    await writeFile(
      outPath(),
      `${JSON.stringify(entry(1))}\n${JSON.stringify(entry(2))}\n`,
      "utf-8",
    );
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "anime",
      outPath: outPath(),
      entryCount: 2,
      partitions: [
        { key: "anime-TV-false", nextPage: 3, done: true },
        { key: "anime-MOVIE-false", nextPage: 2, done: false },
      ],
    });

    const result = await crawl(pair, adapter, {
      dataDir: dir,
      resumePath: outPath(),
    });

    // session totals only count this run
    expect(result).toEqual({ totalEntries: 1, pagesCrawled: 1 });

    const lines = (await readFile(outPath(), "utf-8")).trimEnd().split("\n");

    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[2]).externalId).toBe("9");
  });

  it("throws when the checkpoint partition layout changed", async () => {
    await writeFile(outPath(), "data\n", "utf-8");
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "anime",
      outPath: outPath(),
      entryCount: 1,
      partitions: [{ key: "anime-ONA-false", nextPage: 1, done: false }],
    });

    await expect(
      crawl(pair, mockAdapter({}), { dataDir: dir, resumePath: outPath() }),
    ).rejects.toThrow(/partition layout changed/);
  });

  it("throws on missing checkpoint for resume", async () => {
    await writeFile(outPath(), "data\n", "utf-8");

    await expect(
      crawl(pair, mockAdapter({}), { dataDir: dir, resumePath: outPath() }),
    ).rejects.toThrow(/no usable checkpoint/);
  });

  it("throws when a partition exceeds the page depth cap", async () => {
    // simulate: nextPage already past the boundary via checkpoint
    await writeFile(outPath(), "", "utf-8");
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "anime",
      outPath: outPath(),
      entryCount: 5000,
      partitions: [
        { key: "anime-TV-false", nextPage: 101, done: false },
        { key: "anime-MOVIE-false", nextPage: 1, done: false },
      ],
    });

    await expect(
      crawl(pair, mockAdapter({}), { dataDir: dir, resumePath: outPath() }),
    ).rejects.toThrow(/exceeds 100 pages/);
  });

  it("truncates a partial trailing line before resuming", async () => {
    const adapter = mockAdapter({
      "anime-TV-false:1": { entries: [], hasNextPage: false },
      "anime-MOVIE-false:1": { entries: [entry(2)], hasNextPage: false },
    });

    await writeFile(
      outPath(),
      `${JSON.stringify(entry(1))}\n{"provider":"an`,
      "utf-8",
    );
    await writeCheckpoint(outPath(), {
      provider: "anilist",
      type: "anime",
      outPath: outPath(),
      entryCount: 1,
      partitions: [
        { key: "anime-TV-false", nextPage: 1, done: false },
        { key: "anime-MOVIE-false", nextPage: 1, done: false },
      ],
    });

    await crawl(pair, adapter, { dataDir: dir, resumePath: outPath() });

    const lines = (await readFile(outPath(), "utf-8")).trimEnd().split("\n");

    expect(lines).toHaveLength(2);
    expect(() => JSON.parse(lines[0])).not.toThrow();
  });

  it("throws on resume path mismatch", async () => {
    await writeFile(outPath(), "data\n", "utf-8");

    await expect(
      crawl(pair, mockAdapter({}), {
        dataDir: dir,
        resumePath: "data/raw/other.jsonl",
      }),
    ).rejects.toThrow(/--resume must point at/);
  });

  it("throws on adapter provider mismatch", async () => {
    const wrong: PageAdapter = {
      provider: "mal",
      partitions: () => [],
      fetchPage: async () => ({ entries: [], hasNextPage: false }),
    };

    await expect(crawl(pair, wrong, { dataDir: dir })).rejects.toThrow(
      /adapter mismatch/,
    );
  });
});
