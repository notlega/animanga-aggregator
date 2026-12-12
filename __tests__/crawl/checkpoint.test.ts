import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearCheckpoint,
  readCheckpoint,
  writeCheckpoint,
} from "@crawl/libs/checkpoint";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

describe("checkpoint", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "crawl-checkpoint-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const state = (outPath: string) => ({
    provider: "anilist",
    type: "anime" as const,
    outPath,
    entryCount: 2050,
    partitions: [{ key: "anime-TV-false", nextPage: 42, done: false }],
  });

  it("returns null when no checkpoint exists", async () => {
    const outPath = join(dir, "anilist-anime.jsonl");

    expect(await readCheckpoint(outPath)).toBeNull();
  });

  it("persists and restores state atomically", async () => {
    const outPath = join(dir, "anilist-anime.jsonl");

    await writeCheckpoint(outPath, state(outPath));

    const restored = await readCheckpoint(outPath);

    expect(restored).toEqual(state(outPath));
  });

  it("clears the checkpoint", async () => {
    const outPath = join(dir, "anilist-anime.jsonl");

    await writeCheckpoint(outPath, state(outPath));
    await clearCheckpoint(outPath);

    expect(await readCheckpoint(outPath)).toBeNull();
  });

  it("treats corrupt json as fresh", async () => {
    const outPath = join(dir, "anilist-anime.jsonl");

    await writeFile(`${outPath}.state.json`, "{not json", "utf-8");

    expect(await readCheckpoint(outPath)).toBeNull();
  });

  it("treats wrong-shape state as fresh (nextPage 0)", async () => {
    const outPath = join(dir, "anilist-anime.jsonl");

    await writeFile(
      `${outPath}.state.json`,
      JSON.stringify({
        ...state(outPath),
        partitions: [{ key: "anime-TV-false", nextPage: 0, done: false }],
      }),
      "utf-8",
    );

    expect(await readCheckpoint(outPath)).toBeNull();
  });

  it("treats negative entryCount as fresh", async () => {
    const outPath = join(dir, "anilist-anime.jsonl");

    await writeFile(
      `${outPath}.state.json`,
      JSON.stringify({ ...state(outPath), entryCount: -1 }),
      "utf-8",
    );

    expect(await readCheckpoint(outPath)).toBeNull();
  });

  it("leaves no tmp file behind after write", async () => {
    const outPath = join(dir, "anilist-anime.jsonl");

    await writeCheckpoint(outPath, state(outPath));

    await expect(readFile(`${outPath}.state.json.tmp`)).rejects.toThrow();
  });
});
