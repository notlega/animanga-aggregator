import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendEntries } from "@crawl/libs/jsonl";
import { deriveMalStatsFromMedia, ingestMalStats } from "@db/build-db";
import { openDb } from "@db/connection";
import { afterAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "malstats-"));
const sidecar = join(dir, "mal-enrichment.jsonl");

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

it("upserts the sidecar last-wins", async () => {
  const db = await openDb(join(dir, "animanga.db"));

  await appendEntries(sidecar, [
    {
      malId: 2,
      type: "manga",
      score: 9.46,
      scoredBy: 408724,
      rank: 1,
      popularity: 1,
      members: 817237,
      titleJapanese: "ベルセルク",
      source: "tenrai",
      error: null,
    },
    {
      malId: 999,
      type: "manga",
      score: null,
      scoredBy: null,
      rank: null,
      popularity: null,
      members: null,
      titleJapanese: null,
      source: "tenrai",
      error: "not_found",
    },
  ]);

  await ingestMalStats(db, sidecar);

  await appendEntries(sidecar, [
    {
      malId: 2,
      type: "manga",
      score: 8.0,
      scoredBy: 409000,
      rank: 2,
      popularity: 1,
      members: 818000,
      titleJapanese: "ベルセルク",
      source: "jikan",
      error: null,
    },
  ]);

  await ingestMalStats(db, sidecar);

  const rows = await db.selectFrom("media_mal_stats").selectAll().execute();

  expect(rows).toHaveLength(2);

  const berserk = rows.find((row) => row.mal_id === "2");

  expect(berserk?.score).toBe(8.0);
  expect(berserk?.source).toBe("jikan");

  const dead = rows.find((row) => row.mal_id === "999");

  expect(dead?.error).toBe("not_found");

  await db.destroy();
});

it("derives crawl stats rows from mal media and wins over the sidecar", async () => {
  const db = await openDb(join(dir, "animanga.db"));

  await db
    .insertInto("media")
    .values({
      provider: "mal",
      external_id: "1",
      type: "anime",
      title_native: "カウボーイビバップ",
      score_raw: JSON.stringify({
        value: 8.75,
        scale: 10,
        votes: 1084315,
        rank: 275,
        kind: "mean",
      }),
      popularity: 2103400,
      popularity_rank: 41,
      updated_at: new Date().toISOString(),
    })
    .execute();

  await db
    .insertInto("media_mal_stats")
    .values({
      mal_id: "1",
      type: "anime",
      score: 1,
      scored_by: 1,
      rank: 1,
      popularity: 1,
      members: 1,
      title_japanese: null,
      source: "tenrai",
      error: null,
    })
    .execute();

  const count = await deriveMalStatsFromMedia(db);

  expect(count).toBe(1);

  const row = await db
    .selectFrom("media_mal_stats")
    .selectAll()
    .where("mal_id", "=", "1")
    .where("type", "=", "anime")
    .executeTakeFirstOrThrow();

  expect(row).toMatchObject({
    score: 8.75,
    scored_by: 1084315,
    rank: 275,
    popularity: 41,
    members: 2103400,
    title_japanese: "カウボーイビバップ",
    source: "crawl",
    error: null,
  });

  await db.destroy();
});
