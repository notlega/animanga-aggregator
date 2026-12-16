import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendEntries } from "@crawl/libs/jsonl";
import { ingestMalStats } from "@db/build-db";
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
